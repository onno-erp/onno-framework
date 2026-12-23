package com.example.host;

import java.util.Map;
import java.util.UUID;

import org.springframework.http.MediaType;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RestController;
import su.onno.error.NotFoundException;

/** An application controller outside the framework's packages. */
@RestController
public class HostController {

    @GetMapping("/host/{kind}")
    public void fail(@PathVariable String kind) {
        throw switch (kind) {
            case "typed" -> new NotFoundException("No such order");
            case "security" -> new org.springframework.security.access.AccessDeniedException("@PreAuthorize denied");
            default -> new IllegalArgumentException("host bug");
        };
    }

    @GetMapping("/host/uuid/{id}")
    public void uuid(@PathVariable UUID id) {
    }

    @GetMapping("/api/host/items")
    public Map<String, Object> items() {
        return Map.of("rows", java.util.List.of());
    }

    @PostMapping(value = "/api/host/items", consumes = MediaType.APPLICATION_JSON_VALUE)
    public void create(@RequestBody Map<String, Object> item) {
    }

    @GetMapping("/web/items")
    public Map<String, Object> webItems() {
        return Map.of();
    }
}
