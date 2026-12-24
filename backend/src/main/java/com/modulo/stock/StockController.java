package com.modulo.stock;

import com.modulo.security.AuthenticatedUserService;
import com.modulo.state.PluginStateGrantService;
import java.util.List;
import java.util.Map;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;

/**
 * For the owner under {@code /api/stock}. Morphe and other programs use the second address with a workload token
 * that the owner made for {@value #PROGRAM}: with "state.read" they may check, with "state.write" also book.
 */
@RestController
public class StockController {
  static final String PROGRAM = "morphe-stock", PROGRAMS = "/api/plugin-state/callback/stock";

  public record Lines(List<StockService.Wanted> lines) {}
  public record Order(String id, List<StockService.Pick> lines, String purpose) {}

  private final StockService stock;
  private final AuthenticatedUserService users;
  private final PluginStateGrantService programs;

  public StockController(StockService stock, AuthenticatedUserService users, PluginStateGrantService programs) {
    this.stock = stock;
    this.users = users;
    this.programs = programs;
  }

  @PostMapping("/api/stock/check")
  public StockService.Check check(@RequestBody Lines wanted) {
    return stock.check(users.requireUserId(), wanted.lines());
  }

  @GetMapping("/api/stock/bookings")
  public List<StockService.Booking> bookings() {
    return stock.bookings(users.requireUserId());
  }

  @PostMapping("/api/stock/bookings")
  public StockService.Booking book(@RequestBody Order order) {
    return stock.book(users.requireUserId(), order.id(), order.lines(), order.purpose(), "owner");
  }

  @PostMapping("/api/stock/bookings/{id}/reverse")
  public StockService.Booking reverse(@PathVariable String id) {
    return stock.reverse(users.requireUserId(), id);
  }

  @PostMapping(PROGRAMS + "/check")
  public StockService.Check check(@RequestHeader("X-Modulo-Plugin-Token") String token, @RequestBody Lines wanted) {
    return stock.check(programs.workloadOwner(token, PROGRAM, false), wanted.lines());
  }

  @PostMapping(PROGRAMS + "/bookings")
  public StockService.Booking book(@RequestHeader("X-Modulo-Plugin-Token") String token, @RequestBody Order order) {
    return stock.book(programs.workloadOwner(token, PROGRAM, true), order.id(), order.lines(), order.purpose(), PROGRAM);
  }

  @PostMapping(PROGRAMS + "/bookings/{id}/reverse")
  public StockService.Booking reverse(@RequestHeader("X-Modulo-Plugin-Token") String token, @PathVariable String id) {
    return stock.reverse(programs.workloadOwner(token, PROGRAM, true), id);
  }

  @ExceptionHandler(StockException.class)
  ResponseEntity<Map<String, Object>> refused(StockException refusal) {
    return ResponseEntity.status(refusal.getStatusCode()).body(Map.of("code", refusal.getReason(), "parts", refusal.parts));
  }
}
