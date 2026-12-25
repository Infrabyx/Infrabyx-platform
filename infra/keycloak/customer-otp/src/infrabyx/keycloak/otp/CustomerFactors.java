// The second factors of a customer (R1-D-636): a passkey, an authenticator app and one recovery
// code. Called by `CustomerOtpAuthenticator`, for confidential clients marked
// `ipb.customer.factors=true` only. Every check is Keycloak's own: its WebAuthn, TOTP and
// recovery-code credential providers, with the realm's own policies. The platform decides who may
// ask, makes the passkey challenge, uses it once and limits the tries before it calls these steps.
//   passkey_sign_in  an answer to a challenge  -> the grant goes on, tokens are issued
//   passkey_check    the same answer           -> 202, no token
//   passkey_add      a new passkey             -> 202, with a recovery code for the first factor
//   app_start        -                         -> 202, the secret for the app, kept five minutes
//   app_add          the app's first code      -> 202, as passkey_add
//   app_check        a code of the app         -> 202; Keycloak takes each code once
//   recovery_new     -                         -> 202, a new recovery code; the old one is gone
//   recovery_use     the recovery code         -> 202; every factor of the account is removed
// Nothing given in here is logged.
package infrabyx.keycloak.otp;

import com.webauthn4j.WebAuthnRegistrationManager;
import com.webauthn4j.converter.util.ObjectConverter;
import com.webauthn4j.data.AuthenticationRequest;
import com.webauthn4j.data.PublicKeyCredentialParameters;
import com.webauthn4j.data.PublicKeyCredentialType;
import com.webauthn4j.data.RegistrationData;
import com.webauthn4j.data.RegistrationParameters;
import com.webauthn4j.data.RegistrationRequest;
import com.webauthn4j.data.attestation.statement.COSEAlgorithmIdentifier;
import com.webauthn4j.data.client.Origin;
import com.webauthn4j.data.client.challenge.DefaultChallenge;
import com.webauthn4j.server.ServerProperty;
import com.webauthn4j.util.exception.WebAuthnException;
import jakarta.ws.rs.core.MultivaluedMap;
import java.nio.charset.StandardCharsets;
import java.security.SecureRandom;
import java.util.Base64;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.regex.Pattern;
import java.util.stream.Collectors;
import org.keycloak.authentication.AuthenticationFlowContext;
import org.keycloak.credential.CredentialModel;
import org.keycloak.credential.CredentialProvider;
import org.keycloak.credential.WebAuthnCredentialModelInput;
import org.keycloak.credential.WebAuthnCredentialProvider;
import org.keycloak.credential.WebAuthnPasswordlessCredentialProviderFactory;
import org.keycloak.models.RealmModel;
import org.keycloak.models.SingleUseObjectProvider;
import org.keycloak.models.UserCredentialModel;
import org.keycloak.models.UserModel;
import org.keycloak.models.WebAuthnPolicy;
import org.keycloak.models.credential.OTPCredentialModel;
import org.keycloak.models.credential.RecoveryAuthnCodesCredentialModel;
import org.keycloak.models.credential.WebAuthnCredentialModel;
import org.keycloak.models.utils.Base32;
import org.keycloak.models.utils.CredentialValidation;
import org.keycloak.models.utils.HmacOTP;
import org.keycloak.models.utils.RecoveryAuthnCodesUtils;
import org.keycloak.utils.CredentialHelper;

final class CustomerFactors {
  static final String CLIENT_ATTRIBUTE = "ipb.customer.factors";
  static final int MAX_PASSKEYS = 10;
  static final int MAX_APPS = 2;
  private static final long APP_SECRET_TTL = 300;
  private static final String PASSKEY = WebAuthnCredentialModel.TYPE_PASSWORDLESS;
  private static final Pattern BASE64URL = Pattern.compile("^[A-Za-z0-9_-]{1,16384}$");
  private static final Pattern CHALLENGE = Pattern.compile("^[A-Za-z0-9_-]{43}$");
  private static final Pattern REF = Pattern.compile("^[A-Za-z0-9_-]{22}$");
  private static final Pattern CODE = Pattern.compile("^[0-9]{6}$");
  private static final Pattern RECOVERY = Pattern.compile("^[A-Z0-9]{12}$");
  private static final Pattern LABEL = Pattern.compile("^[^\\p{Cntrl}]{1,80}$");
  private static final Set<String> TRANSPORTS =
      Set.of("usb", "nfc", "ble", "smart-card", "hybrid", "internal");
  private static final SecureRandom RANDOM = new SecureRandom();

  /** The answer of a step. `body` is null for the sign-in, whose answer is the grant itself. */
  record Answer(boolean ok, Map<String, Object> body) {
    static final Answer NO = new Answer(false, null);
  }

  private final AuthenticationFlowContext context;
  private final RealmModel realm;
  private final UserModel user;
  private final MultivaluedMap<String, String> form;

  CustomerFactors(AuthenticationFlowContext context) {
    this.context = context;
    this.realm = context.getRealm();
    this.user = context.getUser();
    this.form = context.getHttpRequest().getDecodedFormParameters();
  }

  static boolean handles(String step) {
    return step != null
        && (step.startsWith("passkey_") || step.startsWith("app_") || step.startsWith("recovery_"));
  }

  /** Whatever Keycloak or the answer throws is a refusal; the reason goes to nobody. */
  Answer run(String step) {
    try {
      return switch (step) {
        case "passkey_sign_in" -> new Answer(passkeyValid(), null);
        case "passkey_check" -> done(passkeyValid());
        case "passkey_add" -> passkeyAdd();
        case "app_start" -> appStart();
        case "app_add" -> appAdd();
        case "app_check" -> done(appValid(field("ipb_code", CODE)));
        case "recovery_new" -> new Answer(true, Map.of("recovery_code", newRecoveryCode()));
        case "recovery_use" -> recoveryUse();
        default -> Answer.NO;
      };
    } catch (WebAuthnException | IllegalArgumentException e) {
      return Answer.NO;
    }
  }

  private static Answer done(boolean ok) {
    return ok ? new Answer(true, Map.of()) : Answer.NO;
  }

  private String field(String name, Pattern shape) {
    String v = form.getFirst(name);
    if (v == null || !shape.matcher(v).matches())
      throw new IllegalArgumentException("a field is missing or has another shape");
    return v;
  }

  private byte[] bytes(String name) {
    return Base64.getUrlDecoder().decode(field(name, BASE64URL));
  }

  private String label() {
    return form.getFirst("ipb_label") == null ? null : field("ipb_label", LABEL);
  }

  private List<CredentialModel> stored(String type) {
    return user.credentialManager().getStoredCredentialsByTypeStream(type).toList();
  }

  private boolean hasFactor() {
    return !stored(PASSKEY).isEmpty() || !stored(OTPCredentialModel.TYPE).isEmpty();
  }

  // ---- the passkey -------------------------------------------------------------------------------

  private WebAuthnPolicy policy() {
    return realm.getWebAuthnPolicyPasswordless();
  }

  /** The site name and the origins are the realm's: nothing of the request names them. */
  private ServerProperty site() {
    WebAuthnPolicy p = policy();
    Set<Origin> origins =
        p.getExtraOrigins().stream().map(Origin::new).collect(Collectors.toCollection(HashSet::new));
    if (p.getRpId() == null || p.getRpId().isEmpty() || origins.isEmpty())
      throw new IllegalArgumentException("the realm names no site for passkeys");
    return ServerProperty.builder()
        .origins(origins)
        .rpId(p.getRpId())
        .challenge(new DefaultChallenge(field("ipb_challenge", CHALLENGE)))
        .build();
  }

  private boolean passkeyValid() {
    // The account comes from the platform. The passkey has to name the same one, when it names one.
    String handle = form.getFirst("ipb_user_handle");
    if (handle != null
        && !handle.isEmpty()
        && !user.getId().equals(new String(bytes("ipb_user_handle"), StandardCharsets.UTF_8)))
      return false;
    WebAuthnCredentialModelInput input = new WebAuthnCredentialModelInput(PASSKEY);
    input.setAuthenticationRequest(
        new AuthenticationRequest(
            bytes("ipb_credential_id"),
            bytes("ipb_authenticator_data"),
            bytes("ipb_client_data"),
            bytes("ipb_signature")));
    input.setAuthenticationParameters(
        new WebAuthnCredentialModelInput.KeycloakWebAuthnAuthenticationParameters(site(), true));
    return user.credentialManager().isValid(input);
  }

  private Answer passkeyAdd() {
    if (stored(PASSKEY).size() >= MAX_PASSKEYS) return Answer.NO;
    Set<String> transports = new HashSet<>();
    String named = form.getFirst("ipb_transports");
    if (named != null)
      for (String t : named.split(",")) if (TRANSPORTS.contains(t)) transports.add(t);
    WebAuthnRegistrationManager manager =
        WebAuthnRegistrationManager.createNonStrictWebAuthnRegistrationManager(
            new ObjectConverter());
    RegistrationData data =
        manager.parse(
            new RegistrationRequest(
                bytes("ipb_attestation_object"), bytes("ipb_client_data"), transports));
    manager.verify(
        data,
        new RegistrationParameters(
            site(),
            List.of(
                new PublicKeyCredentialParameters(
                    PublicKeyCredentialType.PUBLIC_KEY, COSEAlgorithmIdentifier.ES256),
                new PublicKeyCredentialParameters(
                    PublicKeyCredentialType.PUBLIC_KEY, COSEAlgorithmIdentifier.RS256)),
            true));
    var authenticator = data.getAttestationObject().getAuthenticatorData();
    WebAuthnCredentialModelInput input = new WebAuthnCredentialModelInput(PASSKEY);
    input.setAttestedCredentialData(authenticator.getAttestedCredentialData());
    input.setCount(authenticator.getSignCount());
    input.setAttestationStatementFormat(data.getAttestationObject().getFormat());
    input.setTransports(data.getTransports());
    WebAuthnCredentialProvider provider =
        (WebAuthnCredentialProvider)
            context
                .getSession()
                .getProvider(
                    CredentialProvider.class,
                    WebAuthnPasswordlessCredentialProviderFactory.PROVIDER_ID);
    WebAuthnCredentialModel model = provider.getCredentialModelFromCredentialInput(input, label());
    String id = model.getWebAuthnCredentialData().getCredentialId();
    for (CredentialModel c : stored(PASSKEY))
      if (WebAuthnCredentialModel.createFromCredentialModel(c)
          .getWebAuthnCredentialData()
          .getCredentialId()
          .equals(id)) return Answer.NO;
    boolean first = !hasFactor();
    return added(user.credentialManager().createStoredCredential(model).getId(), first);
  }

  // ---- the authenticator app ---------------------------------------------------------------------

  private SingleUseObjectProvider once() {
    return context.getSession().singleUseObjects();
  }

  private String appKey(String ref) {
    return "ipb-app:" + realm.getId() + ":" + ref;
  }

  private Answer appStart() {
    if (stored(OTPCredentialModel.TYPE).size() >= MAX_APPS) return Answer.NO;
    byte[] id = new byte[16];
    RANDOM.nextBytes(id);
    String ref = Base64.getUrlEncoder().withoutPadding().encodeToString(id);
    String secret = HmacOTP.generateSecret(32);
    once().put(appKey(ref), APP_SECRET_TTL, Map.of("u", user.getId(), "s", secret));
    return new Answer(
        true,
        Map.of(
            "ref", ref, "secret", Base32.encode(secret.getBytes(StandardCharsets.UTF_8))));
  }

  private Answer appAdd() {
    if (stored(OTPCredentialModel.TYPE).size() >= MAX_APPS) return Answer.NO;
    String key = appKey(field("ipb_ref", REF));
    String code = field("ipb_code", CODE);
    Map<String, String> kept = once().get(key);
    if (kept == null || !user.getId().equals(kept.get("u"))) return Answer.NO;
    OTPCredentialModel model =
        OTPCredentialModel.createFromPolicy(realm, kept.get("s"), label());
    if (!CredentialValidation.validOTP(code, model, realm.getOTPPolicy().getLookAheadWindow()))
      return Answer.NO;
    // Only the request that takes the secret out keeps it.
    if (once().remove(key) == null) return Answer.NO;
    boolean first = !hasFactor();
    CredentialModel saved = user.credentialManager().createStoredCredential(model);
    // This code was used now: Keycloak remembers it, so that it cannot confirm a step as well.
    if (!user.credentialManager()
        .isValid(new UserCredentialModel(saved.getId(), OTPCredentialModel.TYPE, code))) {
      user.credentialManager().removeStoredCredentialById(saved.getId());
      return Answer.NO;
    }
    return added(saved.getId(), first);
  }

  private boolean appValid(String code) {
    for (CredentialModel c : stored(OTPCredentialModel.TYPE))
      if (user.credentialManager()
          .isValid(new UserCredentialModel(c.getId(), OTPCredentialModel.TYPE, code))) return true;
    return false;
  }

  // ---- the recovery code -------------------------------------------------------------------------

  private Answer added(String id, boolean first) {
    Map<String, Object> body = new LinkedHashMap<>();
    body.put("id", id);
    if (first) body.put("recovery_code", newRecoveryCode());
    return new Answer(true, body);
  }

  /** One code. Keycloak keeps its hash; a second code would never be used, as one removes all. */
  private String newRecoveryCode() {
    String code = RecoveryAuthnCodesUtils.generateRawCodes().get(0);
    for (CredentialModel c : stored(RecoveryAuthnCodesCredentialModel.TYPE))
      user.credentialManager().removeStoredCredentialById(c.getId());
    CredentialHelper.createRecoveryCodesCredential(
        context.getSession(),
        realm,
        user,
        RecoveryAuthnCodesCredentialModel.createFromValues(
            List.of(code), System.currentTimeMillis(), null),
        List.of(code));
    return code;
  }

  private Answer recoveryUse() {
    String code = field("ipb_code", RECOVERY);
    if (stored(RecoveryAuthnCodesCredentialModel.TYPE).isEmpty()
        || !user.credentialManager()
            .isValid(
                new UserCredentialModel("", RecoveryAuthnCodesCredentialModel.TYPE, code)))
      return Answer.NO;
    int removed = 0;
    for (String type : List.of(PASSKEY, OTPCredentialModel.TYPE)) {
      for (CredentialModel c : stored(type)) {
        user.credentialManager().removeStoredCredentialById(c.getId());
        removed++;
      }
    }
    for (CredentialModel c : stored(RecoveryAuthnCodesCredentialModel.TYPE))
      user.credentialManager().removeStoredCredentialById(c.getId());
    return new Answer(true, Map.of("removed", removed));
  }
}
