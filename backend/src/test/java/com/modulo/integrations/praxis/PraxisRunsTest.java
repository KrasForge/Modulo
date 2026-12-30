package com.modulo.integrations.praxis;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import java.util.UUID;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.springframework.beans.factory.ObjectProvider;

class PraxisRunsTest {
  private static final String PROCESS = UUID.randomUUID().toString();
  private final ObjectMapper json = new ObjectMapper();
  private final PraxisClient client = mock(PraxisClient.class);
  private final PraxisSubmissions submissions = mock(PraxisSubmissions.class);
  private final PraxisIdentity.Principal user = mock(PraxisIdentity.Principal.class);
  private PraxisRuns runs;

  @BeforeEach
  @SuppressWarnings("unchecked")
  void setUp() {
    ObjectProvider<PraxisClient> clients = mock(ObjectProvider.class);
    when(clients.getIfAvailable()).thenReturn(client);
    when(user.ownerId()).thenReturn(7L);
    when(user.onBehalfOf()).thenReturn("user-7");
    runs = new PraxisRuns(clients, submissions, mock(PraxisStreamStore.class));
  }

  private ObjectNode spec(String capabilities) throws Exception {
    return (ObjectNode) json.readTree("{\"objective\":\"/stress-test x\",\"executor\":\"harness\",\"inputs\":{\"target\":\"x\"},\"capabilities\":" + capabilities + "}");
  }

  @Test void workWithoutToolsIsAProcess() throws Exception {
    when(client.submit(any(), anyString(), anyString())).thenReturn(json.readTree("{\"process_id\":\"" + PROCESS + "\"}"));
    assertEquals(PROCESS, runs.start(spec("[]"), "key-1", user).path("process_id").asText());
    verify(client, never()).submitGraph(any(), any(), any());
  }

  @Test void workWithToolsIsAGraphThatAsksForThem() throws Exception {
    when(client.submitGraph(any(), eq("key-1"), eq("user-7"))).thenReturn(json.readTree("{\"graph_id\":\"g\",\"nodes\":{\"mission\":\"" + PROCESS + "\"}}"));
    var receipt = runs.start(spec("[{\"resource\":\"executor\",\"actions\":[\"execute\"],\"scope\":\"mcp:chora/chora_run_sweep\"}]"), "key-1", user, 600);
    assertEquals(PROCESS, receipt.path("process_id").asText());
    var graph = ArgumentCaptor.forClass(ObjectNode.class);
    verify(client).submitGraph(graph.capture(), any(), any());
    assertEquals(json.readTree("{\"schema\":\"praxis.process-graph\",\"schema_version\":2,\"nodes\":[{\"node_id\":\"mission\","
        + "\"spec\":{\"objective\":\"/stress-test x\",\"executor\":\"harness\",\"inputs\":{\"target\":\"x\"},\"contract\":{\"required_outputs\":[\"result.json\"]}},"
        + "\"authority\":{\"fs_stage_write\":[\".\"],\"mcp_scopes\":[\"chora/chora_run_sweep\"]}}]}"), graph.getValue());
    verify(submissions).record(7L, PROCESS, "key-1", "/stress-test x", "harness", false);
    verify(submissions).limit(7L, PROCESS, 600);
  }

  @Test void theNetworkIsAskedForAndOtherOutputsStay() throws Exception {
    when(client.submitGraph(any(), any(), any())).thenReturn(json.readTree("{\"nodes\":{\"mission\":\"" + PROCESS + "\"}}"));
    var spec = spec("[{\"resource\":\"network\",\"actions\":[\"connect\"],\"scope\":\"*\"}]");
    spec.putObject("contract").putArray("required_outputs").add("report.md");
    runs.start(spec, "key-1", user);
    var graph = ArgumentCaptor.forClass(ObjectNode.class);
    verify(client).submitGraph(graph.capture(), any(), any());
    var node = graph.getValue().path("nodes").path(0);
    assertEquals("{\"fs_stage_write\":[\".\"],\"mcp_scopes\":[],\"net_egress_fqdns\":[\"*\"]}", node.path("authority").toString());
    assertEquals("[\"report.md\",\"result.json\"]", node.at("/spec/contract/required_outputs").toString());
  }

  @Test void nothingButToolsCanBeAskedFor() throws Exception {
    for (String other : new String[] {"{\"resource\":\"secret\",\"scope\":\"mcp:a/b\"}", "{\"resource\":\"network\",\"scope\":\"example.org\"}", "{\"resource\":\"executor\",\"scope\":\"*\"}", "{\"resource\":\"executor\",\"scope\":\"mcp:chora/*\"}"}) {
      assertThrows(PraxisException.class, () -> runs.start(spec("[" + other + "]"), "key-1", user));
    }
    verify(client, never()).submitGraph(any(), any(), any());
  }
}
