package com.modulo.remote;

import com.modulo.knowledge.NoesisEmbeddings;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.ArrayList;
import java.util.HexFormat;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.web.server.ResponseStatusException;

/**
 * Vectors for the stories of the Daily Briefing, which recognises the same story in two languages by them. They come
 * from Noesis. Vectors are kept per text (LRU), so a briefing asks only for what is new.
 */
@Service
public class EmbeddingService {
  public static final int MAX_TEXTS = NoesisEmbeddings.MOST_TEXTS;
  private static final int CACHE_ENTRIES = 10_000;

  private final NoesisEmbeddings noesis;
  private volatile String model = "";
  private final Map<String, String> cache = new LinkedHashMap<>(1024, 0.75f, true) {
    @Override protected boolean removeEldestEntry(Map.Entry<String, String> eldest) { return size() > CACHE_ENTRIES; }
  };

  public EmbeddingService(NoesisEmbeddings noesis) {
    this.noesis = noesis;
  }

  public record Result(String model, List<String> vectors) {}

  /** Base64 float32 vectors (L2-normalised) for the texts, in order. */
  public Result embed(List<String> texts) {
    if (texts.size() > MAX_TEXTS) throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "EMBEDDING_TOO_MANY_TEXTS");
    List<String> clipped = texts.stream().map(NoesisEmbeddings::clip).toList();
    String[] vectors = new String[clipped.size()];
    List<Integer> missing = new ArrayList<>();
    synchronized (cache) {
      for (int index = 0; index < clipped.size(); index++) {
        String hit = cache.get(key(clipped.get(index)));
        if (hit != null) vectors[index] = hit; else missing.add(index);
      }
    }
    if (!missing.isEmpty()) {
      List<String> batch = missing.stream().map(clipped::get).toList();
      var answer = noesis.embed(batch);
      String known = model;
      // Vectors of two models cannot be compared.
      if (!known.isEmpty() && !known.equals(answer.model()) && missing.size() < clipped.size()) {
        synchronized (cache) { cache.clear(); }
        model = answer.model();
        return embed(texts);
      }
      if (!known.equals(answer.model())) synchronized (cache) { cache.clear(); }
      model = answer.model();
      synchronized (cache) {
        for (int position = 0; position < missing.size(); position++) {
          String vector = answer.vectors().get(position);
          vectors[missing.get(position)] = vector;
          cache.put(key(batch.get(position)), vector);
        }
      }
    }
    return new Result(model, List.of(vectors));
  }

  private static String key(String text) {
    try { return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(text.getBytes(StandardCharsets.UTF_8))); }
    catch (NoSuchAlgorithmException impossible) { throw new IllegalStateException(impossible); }
  }
}
