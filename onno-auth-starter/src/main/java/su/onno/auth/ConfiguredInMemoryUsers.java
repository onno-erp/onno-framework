package su.onno.auth;

import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.util.HashMap;
import java.util.HexFormat;
import java.util.Map;
import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;
import org.springframework.security.core.userdetails.User;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.security.provisioning.InMemoryUserDetailsManager;

/** The built-in, configuration-backed users. Password authentication still uses salted BCrypt. */
final class ConfiguredInMemoryUsers extends InMemoryUserDetailsManager {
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
            String[] roles = user.getRoles() == null ? new String[0] : user.getRoles().toArray(String[]::new);
            createUser(User.withUsername(user.getUsername()).password(encoded).roles(roles).build());
            if (mac != null) {
                // Keep the cookie bound to the configured password without relying on BCrypt's random salt.
                signingCredentials.put(new Credential(user.getUsername(), encoded),
                        HexFormat.of().formatHex(mac.doFinal(user.getPassword().getBytes(StandardCharsets.UTF_8))));
            }
        }
    }

    String signingCredential(String username, String encodedPassword) {
        return signingCredentials.getOrDefault(new Credential(username, encodedPassword), encodedPassword);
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
