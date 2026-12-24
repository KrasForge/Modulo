package com.modulo.kit;

import com.modulo.security.AuthenticatedUserService;
import java.util.Collection;
import java.util.Map;
import org.springframework.http.CacheControl;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.server.ResponseStatusException;

@RestController
@RequestMapping("/api/kits")
public class KitController {
  public record NewWorkspace(String name) {}

  private final KitService kits;
  private final AuthenticatedUserService users;

  public KitController(KitService kits, AuthenticatedUserService users) {
    this.kits = kits;
    this.users = users;
  }

  @GetMapping
  public Collection<Kit> list() {
    users.requireUserId();
    return kits.list();
  }

  @PostMapping("/{kit}/workspaces")
  public KitService.Workspace create(@PathVariable String kit, @RequestBody NewWorkspace body) {
    return kits.create(users.requireUserId(), kit, body.name());
  }

  @ExceptionHandler(ResponseStatusException.class)
  public ResponseEntity<Map<String, String>> failure(ResponseStatusException error) {
    return ResponseEntity.status(error.getStatusCode()).cacheControl(CacheControl.noStore()).body(Map.of("error", String.valueOf(error.getReason())));
  }
}
