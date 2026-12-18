#define NAPI_VERSION 8
#include <node_api.h>
#include <libraw/libraw.h>

#include <algorithm>
#include <cmath>
#include <cstdint>
#include <cstdio>
#include <cstring>
#include <sstream>
#include <string>
#include <vector>

namespace {

constexpr uint64_t MAX_RAW_PIXELS = 100000000ULL;

napi_value MakeString(napi_env env, const std::string& value) {
  napi_value out = nullptr;
  napi_create_string_utf8(env, value.c_str(), value.size(), &out);
  return out;
}

napi_value MakeInt32(napi_env env, int32_t value) {
  napi_value out = nullptr;
  napi_create_int32(env, value, &out);
  return out;
}

napi_value MakeDouble(napi_env env, double value) {
  napi_value out = nullptr;
  napi_create_double(env, value, &out);
  return out;
}

std::string TrimString(const char* raw) {
  if (!raw) return "";
  std::string s(raw);
  const auto first = s.find_first_not_of(" \t\r\n");
  if (first == std::string::npos) return "";
  const auto last = s.find_last_not_of(" \t\r\n");
  return s.substr(first, last - first + 1);
}

std::string FormatFloats4(const float arr[4]) {
  bool anyPositive = false;
  for (int i = 0; i < 4; ++i) {
    if (std::isfinite(arr[i]) && arr[i] > 0.0f) {
      anyPositive = true;
      break;
    }
  }
  if (!anyPositive) return "";
  std::ostringstream oss;
  oss.precision(3);
  oss << std::fixed;
  for (int i = 0; i < 4; ++i) {
    if (i > 0) oss << ' ';
    oss << (std::isfinite(arr[i]) ? arr[i] : 0.0f);
  }
  return oss.str();
}

void PackProcessedToRgba(
    const libraw_processed_image_t* img,
    uint8_t* dstRgba) {
  const uint32_t w = img->width;
  const uint32_t h = img->height;
  const uint64_t totalPixels = static_cast<uint64_t>(w) * static_cast<uint64_t>(h);
  const uint8_t* src = img->data;
  const int colors = img->colors;
  const int shift = img->bits > 8 ? std::max(0, static_cast<int>(img->bits) - 8) : 0;

  if (img->bits > 8) {
    const uint16_t* src16 = reinterpret_cast<const uint16_t*>(src);
    if (colors >= 3) {
      const int stride = colors;
      for (uint64_t i = 0; i < totalPixels; ++i) {
        dstRgba[i * 4 + 0] = static_cast<uint8_t>(src16[i * stride + 0] >> shift);
        dstRgba[i * 4 + 1] = static_cast<uint8_t>(src16[i * stride + 1] >> shift);
        dstRgba[i * 4 + 2] = static_cast<uint8_t>(src16[i * stride + 2] >> shift);
        dstRgba[i * 4 + 3] = (colors >= 4 && stride == 4) ? 255 : 255;
      }
    } else {
      for (uint64_t i = 0; i < totalPixels; ++i) {
        const uint8_t v = static_cast<uint8_t>(src16[i] >> shift);
        dstRgba[i * 4 + 0] = v;
        dstRgba[i * 4 + 1] = v;
        dstRgba[i * 4 + 2] = v;
        dstRgba[i * 4 + 3] = 255;
      }
    }
    return;
  }

  if (colors == 3) {
    for (uint64_t i = 0; i < totalPixels; ++i) {
      const uint64_t s = i * 3;
      const uint64_t d = i * 4;
      dstRgba[d + 0] = src[s + 0];
      dstRgba[d + 1] = src[s + 1];
      dstRgba[d + 2] = src[s + 2];
      dstRgba[d + 3] = 255;
    }
  } else if (colors >= 4) {
    for (uint64_t i = 0; i < totalPixels; ++i) {
      const uint64_t s = i * static_cast<uint64_t>(colors);
      const uint64_t d = i * 4;
      dstRgba[d + 0] = src[s + 0];
      dstRgba[d + 1] = src[s + 1];
      dstRgba[d + 2] = src[s + 2];
      dstRgba[d + 3] = 255;
    }
  } else {
    for (uint64_t i = 0; i < totalPixels; ++i) {
      const uint8_t v = src[i];
      const uint64_t d = i * 4;
      dstRgba[d + 0] = v;
      dstRgba[d + 1] = v;
      dstRgba[d + 2] = v;
      dstRgba[d + 3] = 255;
    }
  }
}

napi_value BuildExifObject(napi_env env, const LibRaw& raw) {
  napi_value exifObj = nullptr;
  napi_create_object(env, &exifObj);

  const auto& idata = raw.imgdata.idata;
  const auto& sizes = raw.imgdata.sizes;
  const auto& other = raw.imgdata.other;
  const auto& color = raw.imgdata.color;
  const auto& lens = raw.imgdata.lens;

  const std::string make = TrimString(idata.make);
  if (!make.empty()) napi_set_named_property(env, exifObj, "cameraMake", MakeString(env, make));

  const std::string model = TrimString(idata.model);
  if (!model.empty()) napi_set_named_property(env, exifObj, "cameraModel", MakeString(env, model));

  std::string lensModel = TrimString(lens.Lens);
  if (lensModel.empty()) lensModel = TrimString(lens.makernotes.Lens);
  const std::string lensMake = TrimString(lens.LensMake);
  if (!lensModel.empty()) {
    if (!lensMake.empty() && lensModel.find(lensMake) == std::string::npos) {
      lensModel = lensMake + " " + lensModel;
    }
    napi_set_named_property(env, exifObj, "lensModel", MakeString(env, lensModel));
  }

  if (other.iso_speed > 0.0f && std::isfinite(other.iso_speed)) {
    napi_set_named_property(
        env, exifObj, "iso", MakeInt32(env, static_cast<int32_t>(std::lround(other.iso_speed))));
  }

  if (other.aperture > 0.0f && std::isfinite(other.aperture)) {
    char buf[32];
    std::snprintf(buf, sizeof(buf), "f/%.1f", other.aperture);
    napi_set_named_property(env, exifObj, "aperture", MakeString(env, buf));
  }

  if (other.shutter > 0.0f && std::isfinite(other.shutter)) {
    char buf[32];
    if (other.shutter >= 1.0f) {
      if (std::fabs(other.shutter - std::round(other.shutter)) < 0.05f) {
        std::snprintf(buf, sizeof(buf), "%.0fs", other.shutter);
      } else {
        std::snprintf(buf, sizeof(buf), "%.1fs", other.shutter);
      }
    } else {
      const int denom = std::max(1, static_cast<int>(std::lround(1.0 / other.shutter)));
      std::snprintf(buf, sizeof(buf), "1/%ds", denom);
    }
    napi_set_named_property(env, exifObj, "shutterSpeed", MakeString(env, buf));
  }

  if (other.focal_len > 0.0f && std::isfinite(other.focal_len)) {
    char buf[32];
    if (std::fabs(other.focal_len - std::round(other.focal_len)) < 0.05f) {
      std::snprintf(buf, sizeof(buf), "%d mm", static_cast<int>(std::lround(other.focal_len)));
    } else {
      std::snprintf(buf, sizeof(buf), "%.1f mm", other.focal_len);
    }
    napi_set_named_property(env, exifObj, "focalLength", MakeString(env, buf));
  }

  const float focal35 = lens.FocalLengthIn35mmFormat > 0
      ? static_cast<float>(lens.FocalLengthIn35mmFormat)
      : static_cast<float>(lens.makernotes.FocalLengthIn35mmFormat);
  if (focal35 > 0.0f && std::isfinite(focal35)) {
    char buf[32];
    std::snprintf(buf, sizeof(buf), "%d mm", static_cast<int>(std::lround(focal35)));
    napi_set_named_property(env, exifObj, "focalLengthIn35mm", MakeString(env, buf));
  }

  if (other.timestamp > 0) {
    napi_set_named_property(
        env, exifObj, "timestamp", MakeDouble(env, static_cast<double>(other.timestamp)));
  }

  const auto& gps = other.parsed_gps;
  if (gps.gpsparsed) {
    const double latSign = gps.latref == 'S' ? -1.0 : 1.0;
    const double lngSign = gps.longref == 'W' ? -1.0 : 1.0;
    const double lat = latSign * (gps.latitude[0] + gps.latitude[1] / 60.0 + gps.latitude[2] / 3600.0);
    const double lng = lngSign * (gps.longitude[0] + gps.longitude[1] / 60.0 + gps.longitude[2] / 3600.0);
    if (std::isfinite(lat) && std::isfinite(lng) && std::fabs(lat) <= 90.0 && std::fabs(lng) <= 180.0) {
      napi_value gpsObj = nullptr;
      napi_create_object(env, &gpsObj);
      napi_set_named_property(env, gpsObj, "latitude", MakeDouble(env, std::round(lat * 1e6) / 1e6));
      napi_set_named_property(env, gpsObj, "longitude", MakeDouble(env, std::round(lng * 1e6) / 1e6));
      if (std::isfinite(gps.altitude) && gps.altitude != 0.0f) {
        const double alt = (gps.altref == 1 ? -1.0 : 1.0) * static_cast<double>(gps.altitude);
        napi_set_named_property(env, gpsObj, "altitudeMeters", MakeDouble(env, std::round(alt * 10.0) / 10.0));
      }
      char fmt[64];
      std::snprintf(
          fmt,
          sizeof(fmt),
          "%.4f° %c, %.4f° %c",
          std::fabs(lat),
          lat >= 0 ? 'N' : 'S',
          std::fabs(lng),
          lng >= 0 ? 'E' : 'W');
      napi_set_named_property(env, gpsObj, "formatted", MakeString(env, fmt));
      napi_set_named_property(env, exifObj, "gps", gpsObj);
    }
  }

  napi_value rawParams = nullptr;
  napi_create_object(env, &rawParams);
  if (sizes.raw_width > 0 && sizes.raw_height > 0) {
    napi_set_named_property(env, rawParams, "sensorWidth", MakeInt32(env, sizes.raw_width));
    napi_set_named_property(env, rawParams, "sensorHeight", MakeInt32(env, sizes.raw_height));
  }
  if (sizes.width > 0 && sizes.height > 0) {
    napi_set_named_property(env, rawParams, "effectiveWidth", MakeInt32(env, sizes.width));
    napi_set_named_property(env, rawParams, "effectiveHeight", MakeInt32(env, sizes.height));
  }
  const std::string cfa = TrimString(idata.cdesc);
  if (!cfa.empty()) {
    napi_set_named_property(env, rawParams, "cfaPattern", MakeString(env, cfa.substr(0, 4)));
  }
  if (color.raw_bps >= 8 && color.raw_bps <= 32) {
    napi_set_named_property(env, rawParams, "bitsPerSample", MakeInt32(env, color.raw_bps));
  }
  if (idata.dng_version > 0) {
    const uint32_t v = idata.dng_version;
    char dngBuf[32];
    std::snprintf(
        dngBuf,
        sizeof(dngBuf),
        "%u.%u.%u.%u",
        (v >> 24) & 0xffU,
        (v >> 16) & 0xffU,
        (v >> 8) & 0xffU,
        v & 0xffU);
    napi_set_named_property(env, rawParams, "dngVersion", MakeString(env, dngBuf));
  }
  const std::string camMul = FormatFloats4(color.cam_mul);
  if (!camMul.empty()) napi_set_named_property(env, rawParams, "cameraMultipliers", MakeString(env, camMul));
  const std::string preMul = FormatFloats4(color.pre_mul);
  if (!preMul.empty()) napi_set_named_property(env, rawParams, "daylightMultipliers", MakeString(env, preMul));
  if (color.black > 0) napi_set_named_property(env, rawParams, "blackLevel", MakeString(env, std::to_string(color.black)));
  if (color.maximum > 0) napi_set_named_property(env, rawParams, "whiteLevel", MakeString(env, std::to_string(color.maximum)));
  if (color.ExifColorSpace > 0) {
    napi_set_named_property(env, rawParams, "exifColorSpace", MakeInt32(env, color.ExifColorSpace));
    std::string csName = "sRGB";
    if (color.ExifColorSpace == 2) csName = "Adobe RGB";
    else if (color.ExifColorSpace == 65535) csName = "未校准 (RAW 原生色域)";
    napi_set_named_property(env, rawParams, "colorSpace", MakeString(env, csName));
  }
  if (color.profile_length > 0) {
    napi_set_named_property(env, rawParams, "colorSpace", MakeString(env, "Embedded ICC Profile"));
  }

  napi_set_named_property(env, exifObj, "rawParams", rawParams);
  return exifObj;
}

napi_value DecodeRawFileSync(napi_env env, napi_callback_info info) {
  size_t argc = 2;
  napi_value argv[2] = {nullptr, nullptr};
  napi_get_cb_info(env, info, &argc, argv, nullptr, nullptr);
  if (argc < 1) {
    napi_throw_type_error(env, nullptr, "Expected RAW file path string");
    return nullptr;
  }

  size_t strLen = 0;
  if (napi_get_value_string_utf8(env, argv[0], nullptr, 0, &strLen) != napi_ok || strLen == 0) {
    napi_throw_type_error(env, nullptr, "Invalid RAW file path string");
    return nullptr;
  }
  std::string filePath(strLen, '\0');
  napi_get_value_string_utf8(env, argv[0], &filePath[0], strLen + 1, &strLen);
  filePath.resize(strLen);

  bool requestedHalfSize = false;
  bool requestedAutoBright = true;
  if (argc >= 2 && argv[1] != nullptr) {
    napi_valuetype optType = napi_undefined;
    if (napi_typeof(env, argv[1], &optType) == napi_ok && optType == napi_object) {
      napi_value halfVal = nullptr;
      if (napi_get_named_property(env, argv[1], "halfSize", &halfVal) == napi_ok) {
        bool hv = false;
        if (napi_get_value_bool(env, halfVal, &hv) == napi_ok) {
          requestedHalfSize = hv;
        }
      }
      napi_value abVal = nullptr;
      if (napi_get_named_property(env, argv[1], "autoBright", &abVal) == napi_ok) {
        bool ab = false;
        if (napi_get_value_bool(env, abVal, &ab) == napi_ok) {
          requestedAutoBright = ab;
        }
      }
    }
  }

  LibRaw raw;
  int rc = raw.open_file(filePath.c_str());
  if (rc != LIBRAW_SUCCESS) {
    std::string msg = std::string("LibRaw open_file failed: ") + libraw_strerror(rc);
    napi_throw_error(env, nullptr, msg.c_str());
    return nullptr;
  }

  std::string warning;
  const uint64_t expectedPixels =
      static_cast<uint64_t>(raw.imgdata.sizes.width) *
      static_cast<uint64_t>(raw.imgdata.sizes.height);

  raw.imgdata.params.use_camera_wb = 1;
  raw.imgdata.params.use_auto_wb = 0;
  raw.imgdata.params.output_color = 1;
  raw.imgdata.params.output_bps = 8;
  raw.imgdata.params.user_qual = 3; // AHD multi-threaded with OpenMP
  raw.imgdata.params.no_auto_bright = requestedAutoBright ? 0 : 1;
  bool usedHalf = requestedHalfSize;
  if (requestedHalfSize) {
    raw.imgdata.params.half_size = 1;
  } else if (expectedPixels > MAX_RAW_PIXELS) {
    raw.imgdata.params.half_size = 1;
    usedHalf = true;
    char wbuf[160];
    std::snprintf(
        wbuf,
        sizeof(wbuf),
        "像素规模 (%ux%u) 超过 100MP 安全限制，已自动切换至 1/2 分辨率显影",
        raw.imgdata.sizes.width,
        raw.imgdata.sizes.height);
    warning = wbuf;
  }

  rc = raw.unpack();
  if (rc != LIBRAW_SUCCESS) {
    std::string msg = std::string("LibRaw unpack failed: ") + libraw_strerror(rc);
    napi_throw_error(env, nullptr, msg.c_str());
    return nullptr;
  }

  rc = raw.dcraw_process();
  if (rc != LIBRAW_SUCCESS) {
    std::string msg = std::string("LibRaw dcraw_process failed: ") + libraw_strerror(rc);
    napi_throw_error(env, nullptr, msg.c_str());
    return nullptr;
  }

  int makeErr = 0;
  libraw_processed_image_t* processed = raw.dcraw_make_mem_image(&makeErr);
  if (!processed || makeErr != LIBRAW_SUCCESS || !processed->data) {
    if (processed) LibRaw::dcraw_clear_mem(processed);
    std::string msg = std::string("LibRaw make_mem_image failed: ") + libraw_strerror(makeErr);
    napi_throw_error(env, nullptr, msg.c_str());
    return nullptr;
  }

  const uint32_t outW = processed->width;
  const uint32_t outH = processed->height;
  const uint64_t outPixels = static_cast<uint64_t>(outW) * static_cast<uint64_t>(outH);
  if (outW == 0 || outH == 0 || outPixels > MAX_RAW_PIXELS) {
    LibRaw::dcraw_clear_mem(processed);
    napi_throw_error(env, nullptr, "Decoded RAW dimensions out of range");
    return nullptr;
  }

  const size_t rgbaBytes = static_cast<size_t>(outPixels * 4ULL);
  void* bufferData = nullptr;
  napi_value rgbaBuf = nullptr;
  napi_status bufStatus = napi_create_buffer(env, rgbaBytes, &bufferData, &rgbaBuf);
  if (bufStatus != napi_ok || !bufferData) {
    LibRaw::dcraw_clear_mem(processed);
    napi_throw_error(env, nullptr, "Failed to allocate RGBA output buffer");
    return nullptr;
  }

  PackProcessedToRgba(processed, static_cast<uint8_t*>(bufferData));
  LibRaw::dcraw_clear_mem(processed);

  napi_value result = nullptr;
  napi_create_object(env, &result);
  napi_set_named_property(env, result, "rgba", rgbaBuf);
  napi_set_named_property(env, result, "width", MakeInt32(env, static_cast<int32_t>(outW)));
  napi_set_named_property(env, result, "height", MakeInt32(env, static_cast<int32_t>(outH)));
  napi_set_named_property(
      env, result, "rawStage", MakeString(env, usedHalf ? "working-proxy" : "full"));
  napi_set_named_property(env, result, "exif", BuildExifObject(env, raw));
  if (!warning.empty()) {
    napi_set_named_property(env, result, "warning", MakeString(env, warning));
  }
  return result;
}

napi_value InitModule(napi_env env, napi_value exports) {
  napi_property_descriptor desc = {
      "decodeRawFileSync",
      nullptr,
      DecodeRawFileSync,
      nullptr,
      nullptr,
      nullptr,
      napi_default,
      nullptr};
  napi_define_properties(env, exports, 1, &desc);
  napi_set_named_property(env, exports, "librawVersion", MakeString(env, LibRaw::version()));
  return exports;
}

}  // namespace

NAPI_MODULE(NODE_GYP_MODULE_NAME, InitModule)
