package com.modulo.testsupport;

import org.springframework.http.converter.ByteArrayHttpMessageConverter;
import org.springframework.http.converter.ResourceHttpMessageConverter;
import org.springframework.http.converter.StringHttpMessageConverter;
import org.springframework.http.converter.json.MappingJackson2HttpMessageConverter;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import org.springframework.test.web.servlet.setup.StandaloneMockMvcBuilder;

/**
 * MockMvc for single controllers with the JSON library of the application. The plain setup does not read
 * {@code spring.http.converters.preferred-json-mapper} and would take Jackson 3.
 */
public final class StandaloneMvc {
  private StandaloneMvc() {}

  @SuppressWarnings("removal")
  public static StandaloneMockMvcBuilder of(Object... controllers) {
    return MockMvcBuilders.standaloneSetup(controllers).setMessageConverters(new ByteArrayHttpMessageConverter(),
        new StringHttpMessageConverter(), new ResourceHttpMessageConverter(), new MappingJackson2HttpMessageConverter());
  }
}
