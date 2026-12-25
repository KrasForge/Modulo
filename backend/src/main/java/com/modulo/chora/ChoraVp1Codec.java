package com.modulo.chora;

import com.fasterxml.jackson.annotation.JsonProperty;
import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.HexFormat;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Set;
import org.springframework.http.HttpStatus;
import org.springframework.web.server.ResponseStatusException;

/**
 * ADR-0017 (§2.4, §4.8, {@code MODULO-230}) stateless 64-byte cache-line-aligned {@code CHORAVP1}
 * binary frame codec for {@code knowledge.chora_graph_explorer}.
 *
 * <p>Wire layout (all multi-byte fields little-endian, every header and record exactly 64 bytes):
 * <ul>
 *   <li><b>Header (64 bytes):</b>
 *       {@code [0..7]} ASCII {@code "CHORAVP1"}, {@code [8..9]} uint16 version (1),
 *       {@code [10..11]} uint16 flags, {@code [12..15]} uint32 nodeCount,
 *       {@code [16..19]} uint32 edgeCount, {@code [20..23]} uint32 frameTick,
 *       {@code [24..31]} int64 validAtEpochMs, {@code [32..39]} int64 knownAtEpochMs,
 *       {@code [40..47]} int64 masterSeed, {@code [48..55]} int64 digestPrefix,
 *       {@code [56..59]} uint32 recordStride (64), {@code [60..63]} uint32 reserved (0).</li>
 *   <li><b>Node Record (64 bytes):</b>
 *       {@code [0..3]} uint32 type (1), {@code [4..7]} uint32 nodeId,
 *       {@code [8..11]} float32 x, {@code [12..15]} float32 y, {@code [16..19]} float32 z,
 *       {@code [20..23]} float32 radius, {@code [24..27]} float32 centrality,
 *       {@code [28..31]} uint32 clusterId, {@code [32..35]} uint32 statusFlags,
 *       {@code [36..63]} UTF-8 null-padded label (28 bytes).</li>
 *   <li><b>Edge Record (64 bytes):</b>
 *       {@code [0..3]} uint32 type (2), {@code [4..7]} uint32 edgeId,
 *       {@code [8..11]} uint32 sourceNodeId, {@code [12..15]} uint32 targetNodeId,
 *       {@code [16..19]} float32 weight, {@code [20..23]} float32 confidence,
 *       {@code [24..27]} uint32 edgeFlags, {@code [28..31]} uint32 reserved,
 *       {@code [32..63]} UTF-8 null-padded predicate (32 bytes).</li>
 * </ul>
 *
 * <p>Per {@code ADR-0013} and {@code ADR-0020}, {@code knowledge.chora_graph_explorer} is a
 * {@code stateless_projector} and performs strictly zero database writes.
 */
public final class ChoraVp1Codec {

  public static final String PLUGIN_ID = "knowledge.chora_graph_explorer";
  public static final String MAGIC = "CHORAVP1";
  public static final byte[] MAGIC_BYTES = MAGIC.getBytes(StandardCharsets.US_ASCII);
  public static final int VERSION = 1;
  public static final int HEADER_BYTES = 64;
  public static final int RECORD_BYTES = 64;
  public static final int RECORD_TYPE_NODE = 1;
  public static final int RECORD_TYPE_EDGE = 2;
  public static final int MAX_RECORDS_PER_FRAME = 100_000;

  public static final int FLAG_BITEMPORAL = 1 << 0;
  public static final int FLAG_CENTRALITY_OVERLAY = 1 << 1;

  public static final int NODE_FLAG_ACTIVE = 1 << 0;
  public static final int NODE_FLAG_CONTRADICTED = 1 << 1;
  public static final int NODE_FLAG_LOGOS_INFERRED = 1 << 2;

  public static final int EDGE_FLAG_REFUTES = 1 << 0;
  public static final int EDGE_FLAG_CONTRADICTED = 1 << 1;
  public static final int EDGE_FLAG_LOGOS_INFERRED = 1 << 2;

  private ChoraVp1Codec() {}

  public record Header(
      int version,
      int flags,
      @JsonProperty("node_count") int nodeCount,
      @JsonProperty("edge_count") int edgeCount,
      @JsonProperty("frame_tick") int frameTick,
      @JsonProperty("valid_at_epoch_ms") long validAtEpochMs,
      @JsonProperty("known_at_epoch_ms") long knownAtEpochMs,
      @JsonProperty("master_seed") long masterSeed,
      @JsonProperty("digest_prefix_hex") String digestPrefixHex,
      @JsonProperty("record_stride") int recordStride) {}

  public record NodeRecord(
      @JsonProperty("node_id") int nodeId,
      float x,
      float y,
      float z,
      float radius,
      float centrality,
      @JsonProperty("cluster_id") int clusterId,
      @JsonProperty("status_flags") int statusFlags,
      String label) {}

  public record EdgeRecord(
      @JsonProperty("edge_id") int edgeId,
      @JsonProperty("source_node_id") int sourceNodeId,
      @JsonProperty("target_node_id") int targetNodeId,
      float weight,
      float confidence,
      @JsonProperty("edge_flags") int edgeFlags,
      String predicate) {}

  public record DecodedViewport(
      @JsonProperty("plugin_id") String pluginId,
      String storage,
      @JsonProperty("read_only") boolean readOnly,
      @JsonProperty("db_writes") int dbWrites,
      @JsonProperty("frame_bytes") int frameBytes,
      @JsonProperty("frame_sha256") String frameSha256,
      Header header,
      List<NodeRecord> nodes,
      List<EdgeRecord> edges) {}

  /** Encodes nodes and edges into a cache-line-aligned 64-byte-strided {@code CHORAVP1} frame. */
  public static byte[] encode(
      int flags,
      int frameTick,
      long validAtEpochMs,
      long knownAtEpochMs,
      long masterSeed,
      List<NodeRecord> nodes,
      List<EdgeRecord> edges) {
    List<NodeRecord> safeNodes = nodes == null ? List.of() : nodes;
    List<EdgeRecord> safeEdges = edges == null ? List.of() : edges;
    if (safeNodes.size() + safeEdges.size() > MAX_RECORDS_PER_FRAME) {
      throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "ChoraVp1FrameTooLarge");
    }

    int totalRecords = safeNodes.size() + safeEdges.size();
    byte[] payload = new byte[HEADER_BYTES + totalRecords * RECORD_BYTES];
    ByteBuffer buf = ByteBuffer.wrap(payload).order(ByteOrder.LITTLE_ENDIAN);

    // Header (64 bytes)
    buf.put(MAGIC_BYTES); // 0..7
    buf.putShort((short) VERSION); // 8..9
    buf.putShort((short) (flags & 0xFFFF)); // 10..11
    buf.putInt(safeNodes.size()); // 12..15
    buf.putInt(safeEdges.size()); // 16..19
    buf.putInt(frameTick); // 20..23
    buf.putLong(validAtEpochMs); // 24..31
    buf.putLong(knownAtEpochMs); // 32..39
    buf.putLong(masterSeed); // 40..47
    buf.putLong(0L); // 48..55 placeholder for digest prefix
    buf.putInt(RECORD_BYTES); // 56..59
    buf.putInt(0); // 60..63 reserved

    for (NodeRecord node : safeNodes) {
      validateFinite(node.x(), "node.x");
      validateFinite(node.y(), "node.y");
      validateFinite(node.z(), "node.z");
      validateFinite(node.radius(), "node.radius");
      validateFinite(node.centrality(), "node.centrality");
      int start = buf.position();
      buf.putInt(RECORD_TYPE_NODE); // 0..3
      buf.putInt(node.nodeId()); // 4..7
      buf.putFloat(node.x()); // 8..11
      buf.putFloat(node.y()); // 12..15
      buf.putFloat(node.z()); // 16..19
      buf.putFloat(node.radius()); // 20..23
      buf.putFloat(node.centrality()); // 24..27
      buf.putInt(node.clusterId()); // 28..31
      buf.putInt(node.statusFlags()); // 32..35
      putFixedUtf8(buf, node.label(), 28); // 36..63
      if (buf.position() - start != RECORD_BYTES) {
        throw new IllegalStateException("CHORAVP1 node record alignment error");
      }
    }

    for (EdgeRecord edge : safeEdges) {
      validateFinite(edge.weight(), "edge.weight");
      validateFinite(edge.confidence(), "edge.confidence");
      int start = buf.position();
      buf.putInt(RECORD_TYPE_EDGE); // 0..3
      buf.putInt(edge.edgeId()); // 4..7
      buf.putInt(edge.sourceNodeId()); // 8..11
      buf.putInt(edge.targetNodeId()); // 12..15
      buf.putFloat(edge.weight()); // 16..19
      buf.putFloat(edge.confidence()); // 20..23
      buf.putInt(edge.edgeFlags()); // 24..27
      buf.putInt(0); // 28..31 reserved
      putFixedUtf8(buf, edge.predicate(), 32); // 32..63
      if (buf.position() - start != RECORD_BYTES) {
        throw new IllegalStateException("CHORAVP1 edge record alignment error");
      }
    }

    // Stamp deterministic 8-byte SHA-256 digest prefix of the body (records) into header bytes 48..55
    byte[] bodyHash = sha256Bytes(Arrays.copyOfRange(payload, HEADER_BYTES, payload.length));
    long digestPrefix = ByteBuffer.wrap(bodyHash, 0, 8).order(ByteOrder.LITTLE_ENDIAN).getLong();
    buf.putLong(48, digestPrefix);
    return payload;
  }

  /** Decodes and validates a 64-byte cache-line-aligned {@code CHORAVP1} binary frame. */
  public static DecodedViewport decode(byte[] frameBytes) {
    if (frameBytes == null || frameBytes.length < HEADER_BYTES || (frameBytes.length % RECORD_BYTES) != 0) {
      throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "InvalidChoraVp1Alignment");
    }
    for (int i = 0; i < MAGIC_BYTES.length; i++) {
      if (frameBytes[i] != MAGIC_BYTES[i]) {
        throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "InvalidChoraVp1Magic");
      }
    }

    ByteBuffer buf = ByteBuffer.wrap(frameBytes).order(ByteOrder.LITTLE_ENDIAN);
    buf.position(8);
    int version = Short.toUnsignedInt(buf.getShort());
    if (version != VERSION) {
      throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "UnsupportedChoraVp1Version");
    }
    int flags = Short.toUnsignedInt(buf.getShort());
    int nodeCount = buf.getInt();
    int edgeCount = buf.getInt();
    int frameTick = buf.getInt();
    long validAtEpochMs = buf.getLong();
    long knownAtEpochMs = buf.getLong();
    long masterSeed = buf.getLong();
    long digestPrefix = buf.getLong();
    int recordStride = buf.getInt();
    buf.getInt(); // reserved

    if (recordStride != RECORD_BYTES) {
      throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "InvalidChoraVp1Stride");
    }
    if (nodeCount < 0 || edgeCount < 0 || (long) nodeCount + edgeCount > MAX_RECORDS_PER_FRAME) {
      throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "InvalidChoraVp1Counts");
    }
    int expectedLength = HEADER_BYTES + (nodeCount + edgeCount) * RECORD_BYTES;
    if (frameBytes.length != expectedLength) {
      throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "ChoraVp1LengthMismatch");
    }

    List<NodeRecord> nodes = new ArrayList<>(nodeCount);
    Set<Integer> nodeIds = new LinkedHashSet<>(nodeCount);
    for (int i = 0; i < nodeCount; i++) {
      int recordType = buf.getInt();
      if (recordType != RECORD_TYPE_NODE) {
        throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "InvalidChoraVp1NodeRecord");
      }
      int nodeId = buf.getInt();
      float x = buf.getFloat();
      float y = buf.getFloat();
      float z = buf.getFloat();
      float radius = buf.getFloat();
      float centrality = buf.getFloat();
      int clusterId = buf.getInt();
      int statusFlags = buf.getInt();
      String label = readFixedUtf8(buf, 28);
      validateFinite(x, "node.x");
      validateFinite(y, "node.y");
      validateFinite(z, "node.z");
      validateFinite(radius, "node.radius");
      validateFinite(centrality, "node.centrality");
      nodeIds.add(nodeId);
      nodes.add(new NodeRecord(nodeId, x, y, z, radius, centrality, clusterId, statusFlags, label));
    }

    List<EdgeRecord> edges = new ArrayList<>(edgeCount);
    for (int i = 0; i < edgeCount; i++) {
      int recordType = buf.getInt();
      if (recordType != RECORD_TYPE_EDGE) {
        throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "InvalidChoraVp1EdgeRecord");
      }
      int edgeId = buf.getInt();
      int sourceNodeId = buf.getInt();
      int targetNodeId = buf.getInt();
      float weight = buf.getFloat();
      float confidence = buf.getFloat();
      int edgeFlags = buf.getInt();
      buf.getInt(); // reserved
      String predicate = readFixedUtf8(buf, 32);
      validateFinite(weight, "edge.weight");
      validateFinite(confidence, "edge.confidence");
      if (!nodeIds.isEmpty() && (!nodeIds.contains(sourceNodeId) || !nodeIds.contains(targetNodeId))) {
        throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "InvalidChoraVp1EdgeEndpoint");
      }
      edges.add(new EdgeRecord(edgeId, sourceNodeId, targetNodeId, weight, confidence, edgeFlags, predicate));
    }

    String digestHex = String.format("%016x", digestPrefix);
    Header header =
        new Header(
            version,
            flags,
            nodeCount,
            edgeCount,
            frameTick,
            validAtEpochMs,
            knownAtEpochMs,
            masterSeed,
            digestHex,
            recordStride);

    return new DecodedViewport(
        PLUGIN_ID,
        "stateless_projector",
        true,
        0,
        frameBytes.length,
        HexFormat.of().formatHex(sha256Bytes(frameBytes)),
        header,
        List.copyOf(nodes),
        List.copyOf(edges));
  }

  private static void validateFinite(float v, String field) {
    if (!Float.isFinite(v)) {
      throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "NonFiniteChoraVp1Float:" + field);
    }
  }

  private static void putFixedUtf8(ByteBuffer buf, String text, int width) {
    byte[] src = text == null ? new byte[0] : text.getBytes(StandardCharsets.UTF_8);
    int len = Math.min(src.length, width);
    // Avoid splitting a multi-byte UTF-8 sequence
    while (len > 0 && len < src.length && (src[len] & 0xC0) == 0x80) {
      len--;
    }
    buf.put(src, 0, len);
    for (int i = len; i < width; i++) {
      buf.put((byte) 0);
    }
  }

  private static String readFixedUtf8(ByteBuffer buf, int width) {
    byte[] raw = new byte[width];
    buf.get(raw);
    int end = 0;
    while (end < width && raw[end] != 0) {
      end++;
    }
    return new String(raw, 0, end, StandardCharsets.UTF_8);
  }

  private static byte[] sha256Bytes(byte[] data) {
    try {
      return MessageDigest.getInstance("SHA-256").digest(data);
    } catch (Exception e) {
      throw new IllegalStateException(e);
    }
  }
}
