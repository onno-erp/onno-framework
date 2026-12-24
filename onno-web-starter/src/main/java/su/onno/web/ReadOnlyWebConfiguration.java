package su.onno.web;

import su.onno.access.WebMutation;
import su.onno.service.WebProperties;

import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import org.springframework.boot.autoconfigure.AutoConfiguration;
import org.springframework.boot.autoconfigure.condition.ConditionalOnWebApplication;
import org.springframework.boot.context.properties.EnableConfigurationProperties;
import org.springframework.web.method.HandlerMethod;
import org.springframework.web.servlet.HandlerInterceptor;
import org.springframework.web.servlet.config.annotation.InterceptorRegistry;
import org.springframework.web.servlet.config.annotation.WebMvcConfigurer;

/** Also applies to starter controllers when the default UI is disabled. */
@AutoConfiguration
@ConditionalOnWebApplication(type = ConditionalOnWebApplication.Type.SERVLET)
@EnableConfigurationProperties(WebProperties.class)
public class ReadOnlyWebConfiguration implements WebMvcConfigurer {

    private final WebProperties properties;

    public ReadOnlyWebConfiguration(WebProperties properties) {
        this.properties = properties;
    }

    @Override
    public void addInterceptors(InterceptorRegistry registry) {
        registry.addInterceptor(new HandlerInterceptor() {
            @Override
            public boolean preHandle(HttpServletRequest request, HttpServletResponse response, Object handler) {
                if (handler instanceof HandlerMethod method && isMutation(request.getMethod(), method)) {
                    properties.requireWritable();
                }
                return true;
            }
        });
    }

    private static boolean isMutation(String verb, HandlerMethod method) {
        WebMutation override = method.getMethodAnnotation(WebMutation.class);
        if (override != null) {
            return override.value();
        }
        // Leave application and third-party controllers to their own policies.
        if (!method.getBeanType().getPackageName().startsWith("su.onno.")) {
            return false;
        }
        return switch (verb) {
            case "GET", "HEAD", "OPTIONS", "TRACE" -> false;
            default -> true;
        };
    }
}
