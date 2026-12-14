using System;
using System.Text;
using System.Security.Cryptography;
using Tamar.ITZi;
class AuthenticationPolicyTests
{
    static int count;
    static void Check(bool value) { count++; if (!value) throw new Exception("Bridge policy assertion failed: " + count); }
    static void Main()
    {
        string route = "/api/integrations/itzi/v2/intake-requests";
        Check(AuthenticationModule.IsIntakeRoute("POST", route, "/"));
        Check(AuthenticationModule.IsIntakeRoute("GET", route + "/0123456789abcdef01234567", "/"));
        Check(AuthenticationModule.IsIntakeRoute("GET", route + "/by-external/6e12c612-14ac-44f3-a054-00f8a1f663d4", "/"));
        Check(!AuthenticationModule.IsIntakeRoute("POST", "/api/auth/me", "/"));
        Check(!AuthenticationModule.IsIntakeRoute("GET", "/api/integrations/itzi/v2/me/inquiries", "/"));
        Check(!AuthenticationModule.IsIntakeRoute("POST", route + "/../../me/inquiries", "/"));
        Check(!AuthenticationModule.IsIntakeRoute("DELETE", route, "/"));
        Check(AuthenticationModule.ConnectionAction(true, null, false, null, false) == "CHALLENGE");
        Check(AuthenticationModule.ConnectionAction(true, "Negotiate YQ==", false, null, true) == "CHALLENGE");
        Check(AuthenticationModule.ConnectionAction(true, "Bearer anything", true, "Kerberos", true) == "WINDOWS_REQUIRED");
        Check(AuthenticationModule.ConnectionAction(true, "Negotiate YQ==", true, "Kerberos", true) == "WINDOWS");
        Check(AuthenticationModule.ConnectionAction(true, null, true, "Kerberos", true) == "WINDOWS");
        Check(AuthenticationModule.ConnectionAction(true, null, true, "Kerberos", false) == "WINDOWS_GROUP_REQUIRED");
        Check(AuthenticationModule.ConnectionAction(true, "NTLM YQ==", true, "NTLM", true) == "WINDOWS");
        Check(AuthenticationModule.ConnectionAction(true, "Negotiate YQ==", true, "NTLM", true) == "WINDOWS");
        Check(AuthenticationModule.ConnectionAction(true, null, true, "unknown", true) == "WINDOWS_PROTOCOL_NOT_ALLOWED");
        Check(AuthenticationModule.ConnectionAction(false, "Negotiate YQ==", true, "Kerberos", true) == "TLS_REQUIRED");
        Check(AuthenticationModule.ConnectionAction(true, "Basic abc", true, "Kerberos", true) == "WINDOWS_REQUIRED");
        Check(AuthenticationModule.IsIntegrationRoute("GET", "/api/integrations/itzi/v2/catalog", "/"));
        Check(AuthenticationModule.IsIntegrationRoute("POST", "/tamar/api/integrations/itzi/v2/inquiries/0123456789abcdef01234567/work-updates", "/tamar"));
        Check(AuthenticationModule.IsIntegrationRoute("GET", "/api/integrations/itzi/v2/rooms/0123456789abcdef01234567/inquiries?status=open", "/"));
        Check(!AuthenticationModule.IsIntegrationRoute("GET", "/api/auth/me", "/"));
        Check(!AuthenticationModule.IsIntegrationRoute("POST", route + "/../../me/inquiries", "/"));
        byte[] body=Encoding.UTF8.GetBytes("{\"subject\":\"\u05e9\u05dc\u05d5\u05dd\"}");
        string canonical=AuthenticationModule.Canonical("POST",route,"0123456789abcdef01234567","S-1-5-21-111-222-333-9999","1793912400000",new String('a',32),body,"6e12c612-14ac-44f3-a054-00f8a1f663d4");
        using(RSACryptoServiceProvider rsa=new RSACryptoServiceProvider(2048, new CspParameters { ProviderType=24, Flags=CspProviderFlags.CreateEphemeralKey })) {
            rsa.PersistKeyInCsp=false;
            string signature=Convert.ToBase64String(rsa.SignData(Encoding.UTF8.GetBytes(canonical),CryptoConfig.MapNameToOID("SHA256")));
            RSAParameters key=rsa.ExportParameters(false);
            Console.WriteLine("{\"passed\":"+count+",\"canonical\":\""+Convert.ToBase64String(Encoding.UTF8.GetBytes(canonical))+"\",\"body\":\""+Convert.ToBase64String(body)+"\",\"n\":\""+Convert.ToBase64String(key.Modulus)+"\",\"e\":\""+Convert.ToBase64String(key.Exponent)+"\",\"signature\":\""+signature+"\"}");
        }
    }
}
