using System;
using System.Configuration;
using System.IO;
using System.Security.Cryptography;
using System.Security.Principal;
using System.Text;
using System.Text.RegularExpressions;
using System.Web;
using System.Xml;

namespace Tamar.ITZi
{
    // IIS authenticates the connection; requester data belongs to ITZ.
    public sealed class AuthenticationModule : IHttpModule
    {
        public void Init(HttpApplication app) { app.PostAuthenticateRequest += Authenticate; }
        public void Dispose() { }
        public static bool IsIntakeRoute(string method, string rawUrl, string applicationPath)
        {
            string prefix = (applicationPath == "/" ? "" : applicationPath.TrimEnd('/')) + "/api/integrations/itzi/v2/intake-requests";
            return (method == "POST" && rawUrl == prefix) || (method == "GET" && Regex.IsMatch(rawUrl ?? "", "^" + Regex.Escape(prefix) + "/(?:[a-f0-9]{24}|by-external/[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12})$"));
        }
        public static bool IsIntegrationRoute(string method, string rawUrl, string applicationPath)
        {
            if (IsIntakeRoute(method, rawUrl, applicationPath)) return true;
            string prefix = (applicationPath == "/" ? "" : applicationPath.TrimEnd('/')) + "/api/integrations/itzi/v2";
            string target = rawUrl == null ? "" : rawUrl.Split('?')[0];
            if (!target.StartsWith(prefix + "/", StringComparison.Ordinal)) return false;
            string route = target.Substring(prefix.Length);
            if (method == "GET") return Regex.IsMatch(route, @"^/(?:catalog|me/inquiries|inquiries(?:/[a-f0-9]{24})?|technicians/[A-Za-z0-9]{1,32}/rooms|rooms/[a-f0-9]{24}/(?:members|inquiries))$");
            return method == "POST" && Regex.IsMatch(route, @"^/(?:intake-requests/[a-f0-9]{24}/reports/ISSUE_REPORT|me/inquiries/[a-f0-9]{24}/close|inquiries/[a-f0-9]{24}/(?:claim|assign|work-updates|close))$");
        }
        public static string ConnectionAction(bool secure, string authorization, bool authenticated, string mechanism, bool allowedGroup)
        {
            if (!secure) return "TLS_REQUIRED";
            if (!String.IsNullOrEmpty(authorization) && !Regex.IsMatch(authorization, "^(?:Negotiate|NTLM) [A-Za-z0-9+/=]+$", RegexOptions.IgnoreCase)) return "WINDOWS_REQUIRED";
            if (!authenticated) return "CHALLENGE";
            if (!String.Equals(mechanism, "Kerberos", StringComparison.OrdinalIgnoreCase) && !String.Equals(mechanism, "NTLM", StringComparison.OrdinalIgnoreCase)) return "WINDOWS_PROTOCOL_NOT_ALLOWED";
            return allowedGroup ? "WINDOWS" : "WINDOWS_GROUP_REQUIRED";
        }
        public static string Canonical(string method, string url, string client, string sid, string time, string nonce, byte[] body, string idempotencyKey)
        {
            string hash;
            using (SHA256 sha = SHA256.Create()) hash = BitConverter.ToString(sha.ComputeHash(body)).Replace("-", "").ToLowerInvariant();
            return String.Join("\n", new string[] { "ITZI-IIS-1", method, url, client, sid, time, nonce, hash, idempotencyKey ?? "" });
        }
        private static void Authenticate(object sender, EventArgs args)
        {
            HttpApplication app = (HttpApplication)sender;
            HttpContext context = app.Context;
            string rootPath = context.Request.ApplicationPath == "/" ? "" : context.Request.ApplicationPath.TrimEnd('/');
            if (!Regex.IsMatch(context.Request.RawUrl ?? "", "^" + Regex.Escape(rootPath) + "/api/integrations/itzi/v2(?:/|$|\\?)")) return;
            context.Response.Headers["X-Tamar-ITZi-Gateway"] = "iis-windows";
            try
            {
                foreach (string name in new string[] { "Client", "Sid", "Time", "Nonce", "Signature" }) context.Request.Headers.Remove("X-Tamar-IIS-" + name);
                string authorization = context.Request.Headers["Authorization"];
                WindowsIdentity identity = context.Request.LogonUserIdentity;
                string nativeAuth = context.Request.ServerVariables["AUTH_TYPE"];
                string authUser = context.Request.ServerVariables["AUTH_USER"];
                string logonUser = context.Request.ServerVariables["LOGON_USER"];
                bool authenticated = identity != null && identity.IsAuthenticated && identity.User != null
                    && (String.Equals(nativeAuth, "Negotiate", StringComparison.OrdinalIgnoreCase) || String.Equals(nativeAuth, "NTLM", StringComparison.OrdinalIgnoreCase))
                    && (!String.IsNullOrEmpty(authUser) || !String.IsNullOrEmpty(logonUser))
                    && (String.IsNullOrEmpty(authUser) || String.Equals(authUser, identity.Name, StringComparison.OrdinalIgnoreCase))
                    && (String.IsNullOrEmpty(logonUser) || String.Equals(logonUser, identity.Name, StringComparison.OrdinalIgnoreCase));
                string action = ConnectionAction(context.Request.IsSecureConnection, authorization, false, null, false);
                XmlElement settings = null;
                if (action == "CHALLENGE" && authenticated)
                {
                    string settingsPath = ConfigurationManager.AppSettings["Tamar.ITZi.ConnectionFile"];
                    if (String.IsNullOrEmpty(settingsPath) || !Path.IsPathRooted(settingsPath)) throw new ConfigurationErrorsException();
                    XmlDocument xml = new XmlDocument(); xml.XmlResolver = null;
                    using (XmlReader reader = XmlReader.Create(settingsPath, new XmlReaderSettings { DtdProcessing = DtdProcessing.Prohibit, XmlResolver = null })) xml.Load(reader);
                    settings = xml.DocumentElement;
                    if (settings.GetAttribute("version") != "2") throw new ConfigurationErrorsException();
                    bool member = new WindowsPrincipal(identity).IsInRole(new SecurityIdentifier(settings.GetAttribute("allowedGroupSid")));
                    string mechanism;
                    using (WindowsIdentity tokenIdentity = new WindowsIdentity(identity.Token)) mechanism = tokenIdentity.AuthenticationType;
                    action = ConnectionAction(true, authorization, true, mechanism, member);
                }
                if (action != "WINDOWS") { Reject(app, action == "CHALLENGE" || action == "WINDOWS_REQUIRED" ? 401 : 403, "ITZI_" + action); return; }
                if (!IsIntegrationRoute(context.Request.HttpMethod, context.Request.RawUrl, context.Request.ApplicationPath)) { Reject(app, 404, "NOT_IMPLEMENTED"); return; }
                string client = settings.GetAttribute("connectionId");
                if (!Regex.IsMatch(client, "^[a-f0-9]{24}$")) throw new ConfigurationErrorsException();
                string route = context.Request.RawUrl.Split('?')[0];
                int limit = route.EndsWith("/reports/ISSUE_REPORT", StringComparison.Ordinal) ? 2 * 1024 * 1024
                    : route.EndsWith("/work-updates", StringComparison.Ordinal) ? 12 * 1024 * 1024 + 262144 : 262144;
                if (context.Request.ContentLength > limit) { Reject(app, 413, "PAYLOAD_TOO_LARGE"); return; }
                byte[] body;
                using (MemoryStream buffer = new MemoryStream())
                {
                    Stream input = context.Request.InputStream;
                    if (input.CanSeek) input.Position = 0;
                    byte[] chunk = new byte[8192]; int count;
                    while ((count = input.Read(chunk, 0, chunk.Length)) > 0)
                    {
                        if (buffer.Length + count > limit) { Reject(app, 413, "PAYLOAD_TOO_LARGE"); return; }
                        buffer.Write(chunk, 0, count);
                    }
                    body = buffer.ToArray();
                    // Restore identical bytes for the native iisnode handler.
                    context.Request.InsertEntityBody();
                }
                string sid = identity.User.Value;
                string time = ((long)(DateTime.UtcNow - new DateTime(1970, 1, 1, 0, 0, 0, DateTimeKind.Utc)).TotalMilliseconds).ToString(System.Globalization.CultureInfo.InvariantCulture);
                string nonce = Guid.NewGuid().ToString("N");
                string canonical = Canonical(context.Request.HttpMethod, context.Request.RawUrl.Substring(rootPath.Length), client, sid, time, nonce, body, context.Request.Headers["Idempotency-Key"]);
                byte[] privateBytes = ProtectedData.Unprotect(Convert.FromBase64String(settings.InnerText.Trim()), null, DataProtectionScope.LocalMachine);
                string signature;
                try
                {
                    using (RSACryptoServiceProvider rsa = new RSACryptoServiceProvider(2048, new CspParameters { ProviderType = 24, Flags = CspProviderFlags.CreateEphemeralKey }))
                    {
                        rsa.PersistKeyInCsp = false;
                        rsa.FromXmlString(Encoding.UTF8.GetString(privateBytes));
                        signature = Convert.ToBase64String(rsa.SignData(Encoding.UTF8.GetBytes(canonical), CryptoConfig.MapNameToOID("SHA256")));
                    }
                }
                finally { Array.Clear(privateBytes, 0, privateBytes.Length); }
                context.Request.Headers.Remove("Authorization");
                context.Request.Headers.Remove("X-ITZI-User-Token");
                context.Request.Headers["X-Tamar-IIS-Client"] = client;
                context.Request.Headers["X-Tamar-IIS-Sid"] = sid;
                context.Request.Headers["X-Tamar-IIS-Time"] = time;
                context.Request.Headers["X-Tamar-IIS-Nonce"] = nonce;
                context.Request.Headers["X-Tamar-IIS-Signature"] = signature;
            }
            catch { Reject(app, 503, "ITZI_WINDOWS_BRIDGE_CONFIGURATION"); }
        }
        private static void Reject(HttpApplication app, int status, string code)
        {
            HttpResponse response = app.Context.Response;
            response.StatusCode = status; response.TrySkipIisCustomErrors = true; response.SuppressFormsAuthenticationRedirect = true;
            response.ContentType = "application/json; charset=utf-8";
            response.Headers["Cache-Control"] = "no-store"; response.Headers["X-Tamar-ITZi-Layer"] = "iis-bridge";
            if (status == 401) response.Headers["WWW-Authenticate"] = "Negotiate, NTLM";
            response.Write("{\"code\":\"" + code + "\",\"message\":\"The Windows integration connection was not accepted\",\"details\":[]}");
            app.CompleteRequest();
        }
    }
}
