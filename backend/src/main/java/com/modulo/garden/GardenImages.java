package com.modulo.garden;

import java.awt.Graphics2D;
import java.awt.geom.AffineTransform;
import java.awt.image.BufferedImage;
import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.util.Optional;
import javax.imageio.ImageIO;

/**
 * Decodes an image and encodes only its pixels again. EXIF, GPS, XMP, thumbnails and comments are
 * not filtered out but never copied.
 */
final class GardenImages {
  record Clean(byte[] bytes, String extension) {}

  private static final long MAX_PIXELS = 50_000_000;

  private GardenImages() {}

  /** Empty for formats the JDK cannot decode, damaged files and oversized images. */
  static Optional<Clean> clean(byte[] original) {
    try (var input = ImageIO.createImageInputStream(new ByteArrayInputStream(original))) {
      var readers = ImageIO.getImageReaders(input);
      if (!readers.hasNext()) return Optional.empty();
      var reader = readers.next();
      try {
        reader.setInput(input, true, true);
        if ((long) reader.getWidth(0) * reader.getHeight(0) > MAX_PIXELS) return Optional.empty();
        boolean jpeg = reader.getFormatName().equalsIgnoreCase("jpeg");
        BufferedImage decoded = reader.read(0);
        BufferedImage upright = redraw(decoded, jpeg ? orientation(original) : 1, jpeg);
        var output = new ByteArrayOutputStream();
        String format = jpeg ? "jpg" : "png";
        return ImageIO.write(upright, format, output) ? Optional.of(new Clean(output.toByteArray(), format)) : Optional.empty();
      } finally {
        reader.dispose();
      }
    } catch (IOException | RuntimeException unreadable) {
      return Optional.empty();
    }
  }

  /** Cameras store the rotation in EXIF, which is about to disappear, so it is applied to the pixels. */
  private static BufferedImage redraw(BufferedImage image, int orientation, boolean opaque) {
    int w = image.getWidth(), h = image.getHeight();
    boolean swapped = orientation >= 5;
    var transform = switch (orientation) {
      case 2 -> new AffineTransform(-1, 0, 0, 1, w, 0);
      case 3 -> new AffineTransform(-1, 0, 0, -1, w, h);
      case 4 -> new AffineTransform(1, 0, 0, -1, 0, h);
      case 5 -> new AffineTransform(0, 1, 1, 0, 0, 0);
      case 6 -> new AffineTransform(0, 1, -1, 0, h, 0);
      case 7 -> new AffineTransform(0, -1, -1, 0, h, w);
      case 8 -> new AffineTransform(0, -1, 1, 0, 0, w);
      default -> new AffineTransform();
    };
    var result = new BufferedImage(swapped ? h : w, swapped ? w : h,
        opaque ? BufferedImage.TYPE_INT_RGB : BufferedImage.TYPE_INT_ARGB);
    Graphics2D graphics = result.createGraphics();
    graphics.drawImage(image, transform, null);
    graphics.dispose();
    return result;
  }

  /** Tag 0x0112 of the first EXIF directory of a JPEG, or 1 (upright). */
  static int orientation(byte[] jpeg) {
    try {
      var data = ByteBuffer.wrap(jpeg);
      int position = 2;
      while (position + 4 < jpeg.length && (data.get(position) & 0xff) == 0xff) {
        int marker = data.get(position + 1) & 0xff;
        int length = data.getShort(position + 2) & 0xffff;
        if (marker == 0xda) return 1;
        if (marker == 0xe1 && data.getInt(position + 4) == 0x45786966) {
          int tiff = position + 10;
          data.order(data.getShort(tiff) == 0x4949 ? ByteOrder.LITTLE_ENDIAN : ByteOrder.BIG_ENDIAN);
          int directory = tiff + data.getInt(tiff + 4);
          int entries = data.getShort(directory) & 0xffff;
          for (int i = 0; i < entries; i++) {
            int entry = directory + 2 + i * 12;
            if ((data.getShort(entry) & 0xffff) == 0x0112) {
              int value = data.getShort(entry + 8);
              return value >= 1 && value <= 8 ? value : 1;
            }
          }
          return 1;
        }
        position += 2 + length;
      }
    } catch (RuntimeException malformed) {
      return 1;
    }
    return 1;
  }
}
