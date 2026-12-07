package su.onno.auth;

import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.util.HashMap;
import java.util.HexFormat;
import java.util.Map;
import javax.crypto.Mac;
import javax.crypto.SecretKeyFactory;
import javax.crypto.spec.PBEKeySpec;
import javax.crypto.spec.SecretKeySpec;
import org.springframework.security.core.userdetails.User;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.security.provisioning.InMemoryUserDetailsManager;

/**
 * The built-in, configuration-backed users. Password authentication still uses salted BCrypt.
 *
 * <p>BCrypt draws a fresh salt on every start, so the stored hash cannot bind a remember-me cookie
 * across restarts. When a signing key is configured, each user also gets a restart-stable signing
 * credential: PBKDF2 over the configured password, salted with an HMAC of the username under the
 * key. The slow derivation keeps a captured cookie from becoming a fast offline oracle for the
 * password should the key leak.
 */
final class ConfiguredInMemoryUsers extends InMemoryUserDetailsManager {
    /** OWASP's 2023 minimum for PBKDF2-HMAC-SHA256. Paid once per configured user at startup. */
    private static final int SIGNING_ITERATIONS = 600_000;

    private final Map<Credential, String> signingCredentials = new HashMap<>();

    private record Credential(String username, String passwordHash) {}

    ConfiguredInMemoryUsers(OnnoAuthProperties properties, PasswordEncoder passwordEncoder) {
        var config = properties.getSession().getRememberMe();
        String key = config.getKey();
        Mac mac = config.isEnabled() && key != null && !key.isBlank() ? signingMac(key) : null;

        for (var user : properties.getUsers()) {
            if (user.getUsername() == null || user.getPassword() == null) {
                throw new IllegalStateException("onno.auth.users entry is missing username or password");
            }
            String encoded = passwordEncoder.encode(user.getPassword());
            // The one normalization: "manager" / "ROLE_manager" become ROLE_MANAGER.
            String[] roles = user.getRoles() == null ? new String[0]
                    : user.getRoles().stream()
                            .map(su.onno.access.AccessSubject::normalizeRole)
                            .filter(r -> !r.isEmpty())
                            .distinct()
                            .toArray(String[]::new);
            createUser(User.withUsername(user.getUsername()).password(encoded).roles(roles).build());
            if (mac != null) {
                // Keep the cookie bound to the configured password without relying on BCrypt's random salt.
                signingCredentials.put(new Credential(user.getUsername(), encoded),
                        signingCredential(mac, user.getUsername(), user.getPassword()));
            }
        }
    }

    String signingCredential(String username, String encodedPassword) {
        return signingCredentials.getOrDefault(new Credential(username, encodedPassword), encodedPassword);
    }

    private static String signingCredential(Mac mac, String username, String password) {
        byte[] salt = mac.doFinal(username.getBytes(StandardCharsets.UTF_8));
        PBEKeySpec spec = new PBEKeySpec(password.toCharArray(), salt, SIGNING_ITERATIONS, 256);
        try {
            return HexFormat.of().formatHex(
                    SecretKeyFactory.getInstance("PBKDF2WithHmacSHA256").generateSecret(spec).getEncoded());
        } catch (GeneralSecurityException ex) {
            throw new IllegalStateException("Could not derive the remember-me signing credential", ex);
        } finally {
            spec.clearPassword();
        }
    }

    private static Mac signingMac(String key) {
        try {
            Mac mac = Mac.getInstance("HmacSHA256");
            mac.init(new SecretKeySpec(key.getBytes(StandardCharsets.UTF_8), "HmacSHA256"));
            return mac;
        } catch (GeneralSecurityException ex) {
            throw new IllegalStateException("Could not initialize remember-me credential signing", ex);
        }
    }
}
