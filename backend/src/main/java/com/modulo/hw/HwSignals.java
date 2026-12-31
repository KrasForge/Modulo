package com.modulo.hw;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ArrayNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/** Recordings of an oscilloscope, a logic analyser, a simulator or an audio interface, reduced to what a screen can show. */
final class HwSignals {
  private static final int MOST_CHANNELS = 16;
  private static final int COLUMNS = 1200;
  private static final int MOST_EDGES = 20_000;
  private final ObjectMapper json;

  HwSignals(ObjectMapper json) {
    this.json = json;
  }

  private static final Map<String, Double> UNITS = Map.of("s", 1.0, "ms", 1e-3, "us", 1e-6, "µs", 1e-6, "ns", 1e-9, "ps", 1e-12);
  private static final Pattern RATE = Pattern.compile("(?i)samplerate:?\\s*([\\d.]+)\\s*([kMG]?)Hz");

  /**
   * CSV as Saleae, sigrok, ngspice and most oscilloscopes write it: a first column with the time, or sigrok's comment with the sample
   * rate. A channel with only 0 and 1 is digital and keeps its edges; any other keeps the highest and lowest value of each column.
   */
  HwReports.Report capture(byte[] content) {
    String text = HwReports.text(content);
    Matcher rate = RATE.matcher(text.substring(0, Math.min(text.length(), 4000)));
    double step = rate.find() ? 1 / (Double.parseDouble(rate.group(1)) * switch (rate.group(2).toLowerCase(Locale.ROOT)) { case "k" -> 1e3; case "m" -> 1e6; case "g" -> 1e9; default -> 1.0; }) : 0;
    List<double[]> rows = new ArrayList<>();
    List<String> names = null;
    char comma = 0;
    double unit = 1;
    for (String line : (Iterable<String>) text.lines()::iterator) {
      if (line.isBlank() || line.startsWith(";") || line.startsWith("#")) continue;
      if (comma == 0) comma = line.indexOf('\t') >= 0 ? '\t' : line.indexOf(';') >= 0 ? ';' : line.indexOf(',') >= 0 ? ',' : ' ';
      String[] cells = comma == ' ' ? line.trim().split("\\s+") : line.split(Pattern.quote(String.valueOf(comma)), -1);
      double[] row = numbers(cells);
      if (row == null) {
        if (rows.isEmpty() && (names == null || cells.length == names.size())) {
          // Oscilloscopes write a second row with the units.
          if (names == null) names = new ArrayList<>(List.of(cells));
          Matcher written = Pattern.compile("(?:^|[\\[(\\s])(s|ms|us|µs|ns|ps)[\\])]?\\s*$").matcher(cells[0].trim());
          if (written.find()) unit = UNITS.get(written.group(1));
        }
        continue;
      }
      if (!rows.isEmpty() && rows.get(0).length != row.length) throw HwReports.unreadable("rows_of_different_length");
      rows.add(row);
    }
    if (rows.size() < 2) throw HwReports.unreadable("no_samples");
    int first = step > 0 ? 0 : 1;
    int channels = rows.get(0).length - first;
    if (channels < 1 || channels > MOST_CHANNELS) throw HwReports.unreadable("no_channel_or_too_many");
    double[] time = new double[rows.size()];
    for (int i = 0; i < time.length; i++) {
      time[i] = step > 0 ? i * step : rows.get(i)[0] * unit;
      if (i > 0 && time[i] < time[i - 1]) throw HwReports.unreadable("time_goes_back");
    }
    double start = time[0];
    double length = time[time.length - 1] - start;
    if (!(length > 0)) throw HwReports.unreadable("no_time");
    ObjectNode summary = json.createObjectNode().put("samples", rows.size()).put("start_s", start).put("length_s", length);
    ArrayNode all = summary.putArray("channels");
    for (int c = 0; c < channels; c++) {
      String name = names != null && names.size() > c + first ? names.get(c + first).trim().replaceAll("^\"|\"$", "") : "Channel " + c;
      double[] value = new double[time.length];
      boolean digital = true;
      for (int i = 0; i < value.length; i++) {
        value[i] = rows.get(i)[c + first];
        digital &= value[i] == 0 || value[i] == 1;
      }
      ObjectNode channel = all.addObject().put("name", name.isEmpty() ? "Channel " + c : name).put("digital", digital);
      if (digital) edges(channel, time, value, start);
      else analog(channel, time, value, start, length);
    }
    return new HwReports.Report(step > 0 ? "sigrok" : "CSV", "none", summary);
  }

  private static double[] numbers(String[] cells) {
    double[] row = new double[cells.length];
    try {
      for (int i = 0; i < cells.length; i++) row[i] = Double.parseDouble(cells[i].trim());
    } catch (NumberFormatException word) {
      return null;
    }
    for (double one : row) if (!Double.isFinite(one)) throw HwReports.unreadable("not_a_number");
    return row;
  }

  private static void edges(ObjectNode channel, double[] time, double[] value, double start) {
    channel.put("first", (int) value[0]);
    ArrayNode edges = channel.putArray("edges");
    boolean cut = false;
    for (int i = 1; i < value.length && !cut; i++) {
      if (value[i] == value[i - 1]) continue;
      if (edges.size() >= MOST_EDGES) cut = true;
      else edges.add(time[i] - start);
    }
    channel.put("cut", cut);
  }

  /** Each value counts for as long as it lasted, so a recording with uneven steps gives the right mean. */
  private static void analog(ObjectNode channel, double[] time, double[] value, double start, double length) {
    double low = Double.POSITIVE_INFINITY;
    double high = Double.NEGATIVE_INFINITY;
    double sum = 0;
    double square = 0;
    double[] least = new double[COLUMNS];
    double[] most = new double[COLUMNS];
    java.util.Arrays.fill(least, Double.POSITIVE_INFINITY);
    java.util.Arrays.fill(most, Double.NEGATIVE_INFINITY);
    for (int i = 0; i < value.length; i++) {
      low = Math.min(low, value[i]);
      high = Math.max(high, value[i]);
      if (i > 0) {
        double width = time[i] - time[i - 1];
        sum += width * (value[i] + value[i - 1]) / 2;
        square += width * (value[i] * value[i] + value[i] * value[i - 1] + value[i - 1] * value[i - 1]) / 3;
      }
      int column = (int) Math.min(COLUMNS - 1, (time[i] - start) / length * COLUMNS);
      least[column] = Math.min(least[column], value[i]);
      most[column] = Math.max(most[column], value[i]);
    }
    double mean = sum / length;
    channel.put("min", low).put("max", high).put("mean", mean).put("rms", Math.sqrt(square / length)).put("ripple", high - low);
    ArrayNode columns = channel.putArray("columns");
    for (int i = 0; i < COLUMNS; i++) {
      if (most[i] < least[i]) continue;
      columns.addArray().add((i + 0.5) / COLUMNS * length).add(least[i]).add(most[i]);
    }
  }

  // ------------------------------------------------------------------- audio

  /** THD+N and SNR of a recorded test tone in a WAV file with PCM or float samples. */
  HwReports.Report audio(byte[] content) {
    if (content.length < 44 || !tag(content, 0).equals("RIFF") || !tag(content, 8).equals("WAVE")) throw HwReports.unreadable("not_a_wav_file");
    ByteBuffer data = ByteBuffer.wrap(content).order(ByteOrder.LITTLE_ENDIAN);
    int format = 0;
    int channels = 0;
    int rate = 0;
    int bits = 0;
    for (int at = 12; at + 8 <= content.length; ) {
      String tag = tag(content, at);
      long size = data.getInt(at + 4) & 0xffffffffL;
      int body = at + 8;
      if (tag.equals("fmt ") && size >= 16 && body + 16 <= content.length) {
        format = data.getShort(body) & 0xffff;
        if (format == 0xfffe && size >= 26 && body + 26 <= content.length) format = data.getShort(body + 24) & 0xffff;
        channels = data.getShort(body + 2);
        rate = data.getInt(body + 4);
        bits = data.getShort(body + 14);
      } else if (tag.equals("data")) {
        boolean floats = format == 3 && bits == 32;
        if (channels < 1 || rate < 1000 || !(floats || format == 1 && (bits == 16 || bits == 24 || bits == 32))) throw HwReports.unreadable("wav_format_unknown");
        int frame = channels * bits / 8;
        int frames = (int) (Math.min(size, content.length - body) / frame);
        double[] left = new double[frames];
        for (int i = 0; i < frames; i++) {
          int p = body + i * frame;
          left[i] = floats ? data.getFloat(p) : bits == 16 ? data.getShort(p) / 32768.0 : bits == 32 ? data.getInt(p) / 2147483648.0
              : ((content[p + 2] << 16) | (content[p + 1] & 0xff) << 8 | content[p] & 0xff) / 8388608.0;
        }
        return tone(left, rate);
      }
      at = (int) Math.min(Integer.MAX_VALUE - 9L, body + size + (size & 1));
      if (at < 0) break;
    }
    throw HwReports.unreadable("wav_without_samples");
  }

  private static String tag(byte[] content, int at) {
    return new String(content, at, 4, java.nio.charset.StandardCharsets.ISO_8859_1);
  }

  /** The strongest frequency is the tone, its multiples are distortion, and the rest from 20 Hz to 20 kHz is noise. */
  private HwReports.Report tone(double[] sample, int rate) {
    int size = Integer.highestOneBit(Math.min(sample.length, 1 << 17));
    if (size < 4096) throw HwReports.unreadable("recording_too_short");
    double[] re = new double[size];
    double[] im = new double[size];
    int from = (sample.length - size) / 2;
    double peak = 0;
    double[] window = {0.35875, 0.48829, 0.14128, 0.01168}; // Blackman-Harris: its leakage lies below 24 bits of audio
    for (int i = 0; i < size; i++) {
      double phase = 2 * Math.PI * i / size;
      re[i] = sample[from + i] * (window[0] - window[1] * Math.cos(phase) + window[2] * Math.cos(2 * phase) - window[3] * Math.cos(3 * phase));
      peak = Math.max(peak, Math.abs(sample[from + i]));
    }
    fft(re, im);
    double bin = (double) rate / size;
    int low = (int) Math.max(5, Math.ceil(20 / bin));
    int high = (int) Math.min(size / 2 - 1, Math.floor(20_000 / bin));
    double[] power = new double[size / 2];
    int top = low;
    for (int i = low; i <= high; i++) {
      power[i] = re[i] * re[i] + im[i] * im[i];
      if (power[i] > power[top]) top = i;
    }
    if (power[top] < 1e-12) throw HwReports.unreadable("silence");
    boolean[] taken = new boolean[size / 2];
    double tone = take(power, taken, top, low, high);
    double harmonics = 0;
    for (int k = 2; k <= 10 && (long) k * top <= high; k++) harmonics += take(power, taken, k * top, low, high);
    double noise = 0;
    for (int i = low; i <= high; i++) if (!taken[i]) noise += power[i];
    // A digital source can be free of noise; the ratio still has to be a number.
    double floor = tone * 1e-20;
    ObjectNode summary = json.createObjectNode().put("rate_hz", rate).put("tone_hz", Math.round(top * bin * 10) / 10.0).put("peak_dbfs", decibel(peak * peak))
        .put("thdn_db", decibel(Math.max(harmonics + noise, floor) / tone)).put("thd_db", decibel(Math.max(harmonics, floor) / tone)).put("snr_db", decibel(tone / Math.max(noise, floor)))
        .put("clipped", peak >= 0.9999);
    return new HwReports.Report("WAV", "none", summary);
  }

  private static double take(double[] power, boolean[] taken, int at, int low, int high) {
    double sum = 0;
    for (int i = Math.max(low, at - 5); i <= Math.min(high, at + 5); i++) {
      if (!taken[i]) sum += power[i];
      taken[i] = true;
    }
    return sum;
  }

  private static double decibel(double ratio) {
    return Math.round(100 * Math.log10(ratio)) / 10.0;
  }

  static void fft(double[] re, double[] im) {
    int n = re.length;
    for (int i = 1, j = 0; i < n; i++) {
      int bit = n >> 1;
      for (; (j & bit) != 0; bit >>= 1) j ^= bit;
      j ^= bit;
      if (i < j) {
        double a = re[i];
        re[i] = re[j];
        re[j] = a;
        a = im[i];
        im[i] = im[j];
        im[j] = a;
      }
    }
    for (int length = 2; length <= n; length <<= 1) {
      double angle = -2 * Math.PI / length;
      for (int k = 0; k < length / 2; k++) {
        double c = Math.cos(angle * k);
        double s = Math.sin(angle * k);
        for (int i = k; i < n; i += length) {
          int j = i + length / 2;
          double x = re[j] * c - im[j] * s;
          double y = re[j] * s + im[j] * c;
          re[j] = re[i] - x;
          im[j] = im[i] - y;
          re[i] += x;
          im[i] += y;
        }
      }
    }
  }
}
