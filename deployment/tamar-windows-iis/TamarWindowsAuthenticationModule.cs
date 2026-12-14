using System;
using System.Collections.Generic;
using System.Configuration;
using System.Diagnostics;
using System.IO;
using System.Security.Cryptography;
using System.Security.Principal;
using System.Text;
using System.Text.RegularExpressions;
using System.Web;
using System.Web.Script.Serialization;

namespace Tamar.WindowsAuthentication
{
    public sealed class AuthenticationModule : IHttpModule
    {
        private const string ProofHeader = "X-Tamar-Windows-Proof";
        private static readonly JavaScriptSerializer Json = new JavaScriptSerializer();

        public sealed class Settings
        {
            public string Domain { get; set; }
            public string KeyPath { get; set; }
            public bool AllowNtlm { get; set; }
        }

        public void Init(HttpApplication app) { app.PostAuthenticateRequest += Authenticate; }
        public void Dispose() { }

        public static bool IsUserRoute(string rawUrl)
        {
            string route = (rawUrl ?? "").Split('?')[0];
            if (Regex.IsMatch(route, @"^/api/(?:health|integrations/itzi/v2)(?:/|$)", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant)) return false;
            return Regex.IsMatch(route, @"^/(?:api|socket\.io)(?:/|$)", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant);
        }

        private static bool Same(string left, string right)
        {
            return String.Equals(left, right, StringComparison.OrdinalIgnoreCase);
        }

        private static Settings ReadSettings()
        {
            string file = ConfigurationManager.AppSettings["Tamar.WindowsAuthentication.SettingsPath"];
            if (String.IsNullOrEmpty(file) || !Path.IsPathRooted(file)) throw new ConfigurationErrorsException();
            Settings settings = Json.Deserialize<Settings>(File.ReadAllText(file));
            if (settings == null || !Regex.IsMatch(settings.Domain ?? "", @"^[A-Za-z0-9][A-Za-z0-9-]{0,14}$")
                || String.IsNullOrEmpty(settings.KeyPath) || !Path.IsPathRooted(settings.KeyPath)) throw new ConfigurationErrorsException();
            return settings;
        }

        private static void Authenticate(object sender, EventArgs args)
        {
            HttpApplication app = (HttpApplication)sender;
            HttpRequest request = app.Context.Request;
            if (!IsUserRoute(request.RawUrl)) return;
            string requestId = Guid.NewGuid().ToString("N");
            try
            {
                request.Headers.Remove(ProofHeader);
                string raw = request.ServerVariables["ALL_RAW"] ?? "";
                if (Regex.IsMatch(raw, @"(?:^|[\r\n])[ \t]*(?:x-iisnode-[^:\r\n]+|x-tamar-windows-proof)[ \t]*:",
                    RegexOptions.IgnoreCase | RegexOptions.CultureInvariant))
                {
                    Reject(app, requestId, 400, "WINDOWS_CLIENT_IDENTITY_HEADER"); return;
                }
                if (request.HttpMethod == "OPTIONS") { Reject(app, requestId, 403, "WINDOWS_PREFLIGHT_NOT_HANDLED"); return; }
                if (request.ApplicationPath != "/" || !request.IsSecureConnection) { Reject(app, requestId, 403, "WINDOWS_TLS_REQUIRED"); return; }

                WindowsIdentity identity = request.LogonUserIdentity;
                string nativeAuth = request.ServerVariables["AUTH_TYPE"];
                string authUser = request.ServerVariables["AUTH_USER"];
                string logonUser = request.ServerVariables["LOGON_USER"];
                if (identity == null || !identity.IsAuthenticated || identity.IsAnonymous || identity.User == null
                    || !(Same(nativeAuth, "Negotiate") || Same(nativeAuth, "NTLM") || Same(nativeAuth, "Kerberos"))
                    || (String.IsNullOrEmpty(authUser) && String.IsNullOrEmpty(logonUser))
                    || (!String.IsNullOrEmpty(authUser) && !Same(authUser, identity.Name))
                    || (!String.IsNullOrEmpty(logonUser) && !Same(logonUser, identity.Name)))
                {
                    Reject(app, requestId, 401, "WINDOWS_AUTHENTICATION_REQUIRED"); return;
                }

                Settings settings = ReadSettings();
                string mechanism;
                using (WindowsIdentity token = new WindowsIdentity(identity.Token)) mechanism = token.AuthenticationType;
                if (!(Same(mechanism, "Kerberos") || settings.AllowNtlm && Same(mechanism, "NTLM")))
                {
                    Reject(app, requestId, 403, "WINDOWS_PROTOCOL_NOT_ALLOWED"); return;
                }
                string[] account = identity.Name.Split('\\');
                if (account.Length != 2 || !Same(account[0], settings.Domain) || !Regex.IsMatch(account[1], @"\A[A-Za-z0-9]{1,32}\z")
                    || !Regex.IsMatch(identity.User.Value, @"^S-1-5-21-(?:[0-9]+-){3}[0-9]+$"))
                {
                    Reject(app, requestId, 403, "WINDOWS_DOMAIN_NOT_ALLOWED"); return;
                }

                Dictionary<string, object> proof = new Dictionary<string, object> {
                    { "version", 2 }, { "account", identity.Name }, { "sid", identity.User.Value },
                    { "authenticationType", Same(mechanism, "Kerberos") ? "Kerberos" : "NTLM" },
                    { "nativeAuth", nativeAuth }
                };
                proof["time"] = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
                proof["nonce"] = Guid.NewGuid().ToString("N");
                string payload = Convert.ToBase64String(Encoding.UTF8.GetBytes(Json.Serialize(proof)));
                byte[] key = Convert.FromBase64String(File.ReadAllText(settings.KeyPath).Trim());
                try
                {
                    request.Headers.Remove("Authorization");
                    request.Headers[ProofHeader] = Sign(key, request.HttpMethod, request.RawUrl, payload);
                }
                finally { Array.Clear(key, 0, key.Length); }
            }
            catch
            {
                Reject(app, requestId, 503, "WINDOWS_BRIDGE_UNAVAILABLE");
            }
        }

        public static string Sign(byte[] key, string method, string url, string payload)
        {
            if (key.Length != 32) throw new ConfigurationErrorsException();
            string canonical = String.Join("\n", new string[] { "TAMAR-WINDOWS-2", method, url, payload });
            using (HMACSHA256 hmac = new HMACSHA256(key))
            {
                byte[] hash = hmac.ComputeHash(Encoding.UTF8.GetBytes(canonical));
                return payload + "." + BitConverter.ToString(hash).Replace("-", "").ToLowerInvariant();
            }
        }

        private static void Reject(HttpApplication app, string requestId, int status, string code)
        {
            Trace.TraceWarning("tamar.windows_bridge_denied requestId={0} code={1}", requestId, code);
            HttpResponse response = app.Context.Response;
            response.StatusCode = status;
            response.TrySkipIisCustomErrors = true;
            response.SuppressFormsAuthenticationRedirect = true;
            response.ContentType = "application/json; charset=utf-8";
            response.Headers["Cache-Control"] = "no-store";
            response.Headers["X-Request-Id"] = requestId;
            response.Write(Json.Serialize(new { success = false, error = new { code = code, message = "IIS Windows authentication could not be verified", requestId = requestId } }));
            app.CompleteRequest();
        }
    }
}
