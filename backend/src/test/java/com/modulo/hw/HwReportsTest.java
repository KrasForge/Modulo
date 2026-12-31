package com.modulo.hw;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.modulo.swe.SweProblem;
import java.io.IOException;
import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.function.IntToDoubleFunction;
import org.junit.jupiter.api.Test;

/** Reports as the tools write them. ERC, DRC, netlist, BOMs and VHDL are those of KrasForge/Radian. */
class HwReportsTest {
  private final ObjectMapper json = new ObjectMapper();
  private final HwReports reports = new HwReports(json);

  static byte[] file(String name) {
    try (var in = HwReportsTest.class.getResourceAsStream("/hw/" + name)) {
      return in.readAllBytes();
    } catch (IOException missing) {
      throw new IllegalStateException(missing);
    }
  }

  private HwReports.Report read(String kind, String text) {
    return reports.read(kind, kind, text.getBytes(StandardCharsets.UTF_8));
  }

  private void refused(String reason, String kind, String text) {
    assertThatThrownBy(() -> read(kind, text)).isInstanceOf(SweProblem.class)
        .satisfies(problem -> assertThat(((SweProblem) problem).details()).containsEntry("reason", reason));
  }

  @Test
  void kicadReportsPassOnlyWhenTheyAreCompleteAndEmpty() {
    assertThat(reports.read("erc", "erc", file("erc.json")).result()).isEqualTo("pass");
    var drc = reports.read("drc", "drc", file("drc.json"));
    assertThat(drc.result()).isEqualTo("pass");
    assertThat(drc.tool()).isEqualTo("KiCad 10.0.6");
    String text = new String(file("drc.json"), StandardCharsets.UTF_8);
    String open = text.replace("\"unconnected_items\": []", "\"unconnected_items\": [{\"type\":\"unconnected_items\",\"severity\":\"error\",\"description\":\"Missing connection\",\"items\":[]}]");
    assertThat(read("drc", open).result()).isEqualTo("fail");
    assertThat(read("drc", open.replace("\"items\":[]", "\"excluded\":true,\"items\":[]")).result()).isEqualTo("warn");
    refused("severities_left_out", "drc", text.replace("\"warning\",", ""));
    refused("no_schematic_parity", "drc", text.replace("\"schematic_parity\": [],", ""));
    refused("not_a_kicad_erc_report", "erc", text);
    refused("not_json", "erc", "nothing");
  }

  @Test
  void aNetlistGivesTheNetsBetweenItsSheets() {
    JsonNode summary = reports.read("netlist", "n", file("netlist.xml")).summary();
    assertThat(summary.path("sheets")).hasSize(5);
    assertThat(net(summary, "GND").path("sheets")).hasSize(5);
    assertThat(net(summary, "GND").path("kind").asText()).isEqualTo("power");
    assertThat(net(summary, "VIN5").path("kind").asText()).isEqualTo("power");
    assertThat(net(summary, "V3V3").path("kind").asText()).isEqualTo("power");
    assertThat(net(summary, "PITCH_IN").path("kind").asText()).isEqualTo("signal");
    assertThat(net(summary, "PITCH_IN").path("sheets")).extracting(JsonNode::asText).containsExactly("/02 | FRONT-PANEL CONTROLS/", "/03 | PATCH JACKS AND MIDI/");
    refused("not_a_kicad_xml_netlist", "netlist", "<!DOCTYPE x [<!ENTITY a SYSTEM \"file:///etc/passwd\">]><export><net>&a;</net></export>");
  }

  private static JsonNode net(JsonNode summary, String name) {
    for (JsonNode one : summary.path("shared")) if (one.path("net").asText().equals(name)) return one;
    throw new AssertionError(name);
  }

  @Test
  void bothFormsOfABomGiveOneLineForEachPart() {
    JsonNode lines = reports.read("bom", "b", file("bom-by-line.csv")).summary().path("lines");
    assertThat(lines.path(0).path("mpn").asText()).isEqualTo("TCC0201X5R104K100ZT");
    assertThat(lines.path(0).path("quantity").asInt()).isEqualTo(17);
    JsonNode parts = reports.read("bom", "b", file("bom-by-part.csv")).summary().path("lines");
    assertThat(parts).anySatisfy(one -> {
      assertThat(one.path("mpn").asText()).isEqualTo("IPS1-110-01-L-D");
      assertThat(one.path("quantity").asInt()).isEqualTo(2);
    });
    var risky = read("bom", "Reference;Value;MPN;Lifecycle;MOQ;MSL;Alternates\nU1;LDO;X1;NRND;3000;3;\n").summary();
    assertThat(risky.path("lines").path(0).path("lifecycle").asText()).isEqualTo("NRND");
    refused("no_reference_column", "bom", "a,b\n1,2\n");
  }

  @Test
  void timingComesFromNextpnrVivadoAndOpenSta() {
    var nextpnr = read("timing", """
        {"critical_paths":[{"from":"posedge clk","to":"posedge clk","path":[{"delay":0.5,"from":{"cell":"mac_reg","port":"Q"},"to":{"cell":"add","port":"A"}},{"delay":7.6,"from":{"cell":"add","port":"F"},"to":{"cell":"out_reg","port":"D"}}]}],
         "fmax":{"clk":{"achieved":123.4,"constraint":100.0}},"utilization":{"TRELLIS_COMB":{"available":24288,"used":4120},"DP16KD":{"available":56,"used":3},"TRELLIS_IO":{"available":197,"used":4}}}""");
    assertThat(nextpnr.result()).isEqualTo("pass");
    assertThat(nextpnr.summary().path("wns_ns").asDouble()).isEqualTo(1.896);
    assertThat(nextpnr.summary().path("paths").path(0).path("from").asText()).isEqualTo("mac_reg");
    assertThat(nextpnr.summary().path("paths").path(0).path("delay_ns").asDouble()).isEqualTo(8.1);
    assertThat(nextpnr.summary().path("utilization").path("lut").path("used").asInt()).isEqualTo(4120);
    assertThat(nextpnr.summary().path("utilization").path("io").path("available").asInt()).isEqualTo(197);
    assertThat(read("timing", "{\"fmax\":{\"clk\":{\"achieved\":90,\"constraint\":100}}}").result()).isEqualTo("fail");

    var vivado = read("timing", """
        | Design Timing Summary
            WNS(ns)      TNS(ns)  TNS Failing Endpoints  TNS Total Endpoints      WHS(ns)      THS(ns)  THS Failing Endpoints
            -------      -------  ---------------------  -------------------      -------      -------  ---------------------
             -0.215       -1.300                      7                12345        0.031        0.000                      0
        sys_clk  {0.000 5.000}        10.000          100.000
        Slack (VIOLATED) :        -0.215ns  (required time - arrival time)
          Source:                 u_mesh/a_reg[3]/C
                                    (rising edge-triggered cell FDRE)
          Destination:            u_mesh/b_reg[7]/D
          Data Path Delay:        9.870ns  (logic 5.1ns)
        | Slice LUTs                 | 21034 |     0 |          0 |     63400 | 33.18 |
        |   LUT as Logic             | 20000 |     0 |          0 |     63400 | 31.55 |
        | Slice Registers            | 18002 |     0 |          0 |    126800 | 14.20 |
        | Block RAM Tile             |    12 |     0 |          0 |       135 |  8.89 |
        | DSPs                       |   180 |     0 |          0 |       240 | 75.00 |
        """);
    assertThat(vivado.result()).isEqualTo("fail");
    assertThat(vivado.summary().path("paths").path(0).path("to").asText()).isEqualTo("u_mesh/b_reg[7]/D");
    assertThat(vivado.summary().path("clocks").path(0).path("achieved_mhz").asDouble()).isEqualTo(97.895);
    assertThat(vivado.summary().path("utilization").path("lut").path("used").asInt()).isEqualTo(21034);
    assertThat(vivado.summary().path("utilization").path("dsp").path("available").asInt()).isEqualTo(240);

    var sta = read("timing", "Startpoint: r1 (rising edge)\nEndpoint: r2 (rising edge)\n   0.12   slack (MET)\nStartpoint: r3\nEndpoint: r4\n  -0.40   slack (VIOLATED)\n");
    assertThat(sta.tool()).isEqualTo("OpenSTA");
    assertThat(sta.result()).isEqualTo("fail");
    assertThat(sta.summary().path("paths").path(0).path("from").asText()).isEqualTo("r3");
    refused("no_timing_and_no_utilization", "timing", "hello");
  }

  private static final String PROVE = "SBY 10:00:00 [fifo_prove] summary: successful proof by k-induction.\nSBY 10:00:00 [fifo_prove] DONE (PASS, rc=0)\n";

  /** SAB-HW-UI-03 */
  @Test
  void aProofWithoutAWitnessIsNeverGreen() {
    var proven = read("formal", PROVE + "SBY 10:00:01 [fifo_cover] engine_0: ##   0:00:00  Reached cover statement at fifo.sv:42.9-42.30 (c_full) in step 7\nSBY 10:00:01 [fifo_cover] DONE (PASS, rc=0)\n");
    assertThat(proven.result()).isEqualTo("pass");
    assertThat(proven.summary().path("verdict").asText()).isEqualTo("PROVEN");
    assertThat(proven.summary().path("unbounded").asBoolean()).isTrue();
    assertThat(proven.summary().path("properties").path(0).path("name").asText()).isEqualTo("c_full (fifo.sv:42)");

    var vacuous = read("formal", PROVE + "SBY 10:00:01 [fifo_cover] engine_0: ##   0:00:00  Unreached cover statement at fifo.sv:42.9-42.30 (c_full).\nSBY 10:00:01 [fifo_cover] DONE (FAIL, rc=2)\n");
    assertThat(vacuous.result()).isEqualTo("fail");
    assertThat(vacuous.summary().path("verdict").asText()).isEqualTo("VACUOUS_PASS_BLOCKED");

    var none = read("formal", PROVE);
    assertThat(none.result()).isEqualTo("fail");
    assertThat(none.summary().path("reason").asText()).isEqualTo("no_cover_statement");

    var wrong = read("formal", "SBY 1 [fifo_prove] engine_0: ##  0:00:00  Assert failed in fifo: fifo.sv:50.5-50.20 (a_no_overflow)\nSBY 1 [fifo_prove] DONE (FAIL, rc=2)\n");
    assertThat(wrong.summary().path("verdict").asText()).isEqualTo("COUNTEREXAMPLE");
    refused("no_finished_sby_task", "formal", "SBY 1 [fifo_prove] starting process\n");

    String morphe = "{\"passed\":true,\"status\":\"proved_unbounded\",\"engine\":\"e\",\"cover_vacuity_failures\":0,\"outcomes\":[{\"name\":\"p\",\"status\":\"proved\",\"cover_hits\":%d}]}";
    assertThat(read("formal", morphe.formatted(3)).result()).isEqualTo("pass");
    assertThat(read("formal", morphe.formatted(0)).summary().path("verdict").asText()).isEqualTo("VACUOUS_PASS_BLOCKED");
  }

  @Test
  void lintTapeoutAndPhysicsReportsKeepTheirVerdict() {
    var lint = read("lint", "%Warning-LATCH: rtl/a.sv:12:3: Latch inferred for signal 'x'\n%Warning-UNOPTFLAT: rtl/a.sv:9:3: Signal unoptimizable: Circular combinational logic\n%Error: rtl/b.sv:1:1: syntax error\n");
    assertThat(lint.result()).isEqualTo("fail");
    assertThat(lint.summary().path("findings")).extracting(one -> one.path("rule").asText()).containsExactly("latch", "comb_loop", "error");
    assertThat(read("lint", "Yosys 0.40\nWarning: found logic loop in module top:\n").summary().path("findings").path(0).path("rule").asText()).isEqualTo("comb_loop");
    refused("not_a_yosys_or_verilator_log", "lint", "");

    String metrics = "{\"magic__drc_error__count\":0,\"design__lvs_error__count\":%d,\"antenna__violating__nets\":0,\"timing__setup__ws\":0.4,\"timing__hold__ws\":0.1,\"design__instance__area\":12000.5}";
    assertThat(read("physical", metrics.formatted(0)).result()).isEqualTo("pass");
    assertThat(read("physical", metrics.formatted(2)).result()).isEqualTo("fail");
    refused("no_drc_or_lvs_count", "physical", "{\"design__instance__area\":1}");

    String witness = "{\"schema\":\"aristoteles.chora.witness-v1\",\"status\":\"%s\",\"worst_droop_mv\":61.5,\"peak_junction_c\":88.2,\"droop_margin_ok\":%s,\"thermal_margin_ok\":true}";
    assertThat(read("physics", witness.formatted("pass", "true")).result()).isEqualTo("pass");
    assertThat(read("physics", witness.formatted("pass", "false")).result()).isEqualTo("fail");
    assertThat(read("physics", "{\"schema\":\"aristoteles.chora.witness-v1\",\"status\":\"needs-parameters\",\"missing_parameters\":[\"pdn_network.vdd\"]}").result()).isEqualTo("none");
  }

  static final String RDL = """
      // UART
      addrmap uart {
        base_address = 0x40000000;
        reg { regwidth = 32; field { sw = rw; reset = 1'b0; } enable[0:0]; field { sw = r; reset = 8'h1F; } level[15:8]; } ctrl @ 0x0;
        reg { field { sw = rw; } value[7:0]; } data @ 0x4;
      };
      """;

  static String rust(String rdl, String more) {
    return "// Auto-generated\npub const SYSTEMRDL_SHA256: &str = \"sha256:" + HwRegisters.sha256(rdl.getBytes(StandardCharsets.UTF_8)) + "\";\npub const BASE_ADDR: usize = 0x40000000;\n"
        + "pub const CTRL_OFFSET: usize = 0x0000;\npub const CTRL_ENABLE_SHIFT: u32 = 0;\npub const CTRL_ENABLE_MASK: u32 = 0x00000001;\npub const CTRL_ENABLE_RESET: u32 = 0x00000000;\n"
        + "pub const CTRL_LEVEL_SHIFT: u32 = 8;\npub const CTRL_LEVEL_MASK: u32 = 0x0000FF00;\npub const CTRL_LEVEL_RESET: u32 = 0x0000001F;\n"
        + "pub const DATA_OFFSET: usize = 0x0004;\npub const DATA_VALUE_SHIFT: u32 = 0;\npub const DATA_VALUE_MASK: u32 = 0x000000FF;\npub const DATA_VALUE_RESET: u32 = 0x00000000;\n" + more;
  }

  @Test
  void aGeneratedFileDriftsWhenTheMapOrTheFileChanges() {
    JsonNode map = read("rdl", RDL).summary();
    JsonNode current = reports.read("regmap", "uart_regs.rs", rust(RDL, "").getBytes(StandardCharsets.UTF_8)).summary();
    assertThat(HwRegisters.drifts(json, map, current)).isEmpty();
    JsonNode moved = read("rdl", RDL.replace("@ 0x4", "@ 0x8")).summary();
    assertThat(HwRegisters.drifts(json, moved, current)).extracting(one -> one.path("name").asText()).containsExactly("SYSTEMRDL_SHA256", "DATA_OFFSET");
    JsonNode edited = reports.read("regmap", "uart_regs.rs", rust(RDL, "pub const EXTRA_OFFSET: usize = 0x10;\n").getBytes(StandardCharsets.UTF_8)).summary();
    assertThat(HwRegisters.drifts(json, map, edited)).extracting(one -> one.path("reason").asText()).containsExactly("not_in_the_map");
    refused("bits_twice:ctrl.level", "rdl", RDL.replace("[15:8]", "[7:0]"));
    refused("register_not_understood", "rdl", RDL.replace("data @ 0x4", "data[4] @ 0x4 += 4"));
  }

  @Test
  void vhdlShowsClocksInstancesAndCrossings() {
    var word = HwRtl.read("src/rtl/cdc_word.vhd", new String(file("cdc_word.vhd"), StandardCharsets.UTF_8)).modules().get(0);
    assertThat(word.clocks()).containsExactly("dst_clk", "src_clk");
    assertThat(word.findings()).extracting(HwRtl.Finding::rule, one -> one.text().split(" ")[0]).contains(org.assertj.core.groups.Tuple.tuple("cdc_synchronised", "req"), org.assertj.core.groups.Tuple.tuple("cdc", "hold"));
    // The length of a signal is not its value.
    assertThat(HwRtl.read("a.vhd", "architecture r of a is begin\n  page <= to_unsigned(index, page'length);\n  x <= not x;\nend r;").modules().get(0).findings()).extracting(HwRtl.Finding::text)
        .containsExactly("x depends on itself without a register");
    var top = HwRtl.read("src/rtl/synth_top.vhd", new String(file("synth_top.vhd"), StandardCharsets.UTF_8));
    assertThat(top.modules().get(0).instances()).extracting(HwRtl.Instance::of).contains("cdc_word", "poly_voices");
    var matrix = HwRtl.matrix(List.of(top.modules().get(0), word), null);
    assertThat(matrix.top()).isEqualTo("synth_top");
    assertThat(matrix.couplings()).isNotEmpty();
  }

  @Test
  void verilogShowsLoopsLatchesOpenCasesAndUnlockedDebug() {
    var modules = HwRtl.read("a.sv", """
        module top(input logic clk_a, clk_b, rst_n, output logic q);
          logic a, b, c, l; // always @(posedge nothing)
          assign a = b & c;
          assign b = a | c;
          always_ff @(posedge clk_a or negedge rst_n) if (!rst_n) c <= 1'b0; else c <= q;
          always_ff @(posedge clk_b) q <= c;
          always_comb begin if (c) l = q; end
          always_comb begin case (c) 1'b0: b2 = 1; endcase end
          fifo #(.W(8)) u_fifo (.clk(clk_a), .d(a), .q());
          sink u_sink (.clk(clk_b), .d(a), .debug_en(1'b1));
        endmodule
        """).modules();
    assertThat(modules).hasSize(1);
    var top = modules.get(0);
    assertThat(top.instances()).extracting(HwRtl.Instance::name).containsExactly("u_fifo", "u_sink");
    assertThat(top.clocks()).containsExactly("clk_a", "clk_b");
    assertThat(top.findings()).extracting(HwRtl.Finding::rule).contains("comb_loop", "latch", "fsm_default", "async_reset", "cdc", "debug_unlock");
    assertThat(top.findings()).anySatisfy(one -> assertThat(one.place() + one.text()).startsWith("a.sv:6c is written on clk_a and read on clk_b"));
    var matrix = HwRtl.matrix(modules, null);
    assertThat(matrix.couplings()).singleElement().satisfies(one -> assertThat(one.kind()).isEqualTo("cdc"));
  }

  @Test
  void capturesKeepEdgesAndStatistics() {
    var digital = read("capture", "Time [s],SCL,SDA\n0.0,1,1\n0.001,1,0\n0.002,0,0\n0.004,1,1\n").summary();
    assertThat(digital.path("length_s").asDouble()).isEqualTo(0.004);
    assertThat(digital.path("channels").path(1).path("edges")).extracting(JsonNode::asDouble).containsExactly(0.001, 0.004);
    var analog = read("capture", "Time (ms),VOUT\n0,3.2\n1,3.4\n2,3.2\n").summary();
    assertThat(analog.path("length_s").asDouble()).isEqualTo(0.002);
    assertThat(analog.path("channels").path(0).path("mean").asDouble()).isCloseTo(3.3, org.assertj.core.data.Offset.offset(1e-9));
    assertThat(analog.path("channels").path(0).path("ripple").asDouble()).isCloseTo(0.2, org.assertj.core.data.Offset.offset(1e-9));
    assertThat(read("capture", "; Samplerate: 1 MHz\nD0,D1\n0,1\n1,1\n0,1\n").summary().path("length_s").asDouble()).isEqualTo(2e-6);
    refused("time_goes_back", "capture", "t,a\n1,0\n0,1\n");
  }

  private static byte[] wav(IntToDoubleFunction signal) {
    int frames = 1 << 16;
    ByteBuffer out = ByteBuffer.allocate(44 + frames * 2).order(ByteOrder.LITTLE_ENDIAN);
    out.put("RIFF".getBytes()).putInt(36 + frames * 2).put("WAVEfmt ".getBytes()).putInt(16).putShort((short) 1).putShort((short) 1).putInt(48000).putInt(96000).putShort((short) 2).putShort((short) 16)
        .put("data".getBytes()).putInt(frames * 2);
    for (int i = 0; i < frames; i++) out.putShort((short) Math.round(32767 * signal.applyAsDouble(i)));
    return out.array();
  }

  @Test
  void aRecordedToneGivesDistortionAndNoise() {
    var clean = reports.read("audio", "a", wav(i -> 0.5 * Math.sin(2 * Math.PI * 997 * i / 48000))).summary();
    assertThat(clean.path("tone_hz").asDouble()).isBetween(996.0, 998.0);
    assertThat(clean.path("thdn_db").asDouble()).isLessThan(-85);
    // A third harmonic at one percent is −40 dB.
    var bent = reports.read("audio", "a", wav(i -> 0.5 * Math.sin(2 * Math.PI * 997 * i / 48000) + 0.005 * Math.sin(2 * Math.PI * 2991 * i / 48000))).summary();
    assertThat(bent.path("thdn_db").asDouble()).isBetween(-40.3, -39.7);
    assertThat(bent.path("snr_db").asDouble()).isGreaterThan(80);
  }

  @Test
  void aBenchmarkNeedsAKernelAndAFigure() {
    assertThat(read("dsp", "{\"kernel\":\"biquad\",\"cycles_per_sample\":41.2,\"other\":1}").summary().path("cycles_per_sample").asDouble()).isEqualTo(41.2);
    refused("no_kernel_or_no_figure", "dsp", "{\"kernel\":\"biquad\"}");
  }
}
