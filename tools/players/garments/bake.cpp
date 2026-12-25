// UV rasteriser and cosine-weighted short range ambient visibility integrator.
#include <algorithm>
#include <cmath>
#include <cstring>
#include <embree4/rtcore.h>
#include <vector>
using namespace std;

struct V {
  float x, y, z;
  V operator+(V q) const { return {x + q.x, y + q.y, z + q.z}; }
  V operator*(float t) const { return {x * t, y * t, z * t}; }
  V cross(V q) const {
    return {y * q.z - q.y * z, z * q.x - q.z * x, x * q.y - y * q.x};
  }
  V unit() const {
    return *this * (1.f / sqrtf(x * x + y * y + z * z + 1.e-20f));
  }
};
extern "C" void visibility(int count, int tris, V *pos, V *normals, int *idx,
                           float *ao, float reach) {
  RTCDevice device = rtcNewDevice("threads=1");
  RTCScene scene = rtcNewScene(device);
  RTCGeometry g = rtcNewGeometry(device, RTC_GEOMETRY_TYPE_TRIANGLE);
  memcpy(rtcSetNewGeometryBuffer(g, RTC_BUFFER_TYPE_VERTEX, 0,
                                 RTC_FORMAT_FLOAT3, sizeof(V), count),
         pos, sizeof(V) * count);
  memcpy(rtcSetNewGeometryBuffer(g, RTC_BUFFER_TYPE_INDEX, 0, RTC_FORMAT_UINT3,
                                 3 * sizeof(int), tris),
         idx, tris * 3 * sizeof(int));
  rtcCommitGeometry(g);
  rtcAttachGeometry(scene, g);
  rtcReleaseGeometry(g);
  rtcCommitScene(scene);
  constexpr int samples = 96;
  for (int i = 0; i < count; ++i) {
    V n = normals[i],
      t = n.cross(abs(n.x) < .9f ? V{1, 0, 0} : V{0, 1, 0}).unit(),
      b = n.cross(t);
    V p = pos[i] + n * .00035f;
    int hits = 0;
    for (int j = 0; j < samples; ++j) {
      float q = (j + .5f) / samples, r = sqrtf(q),
            a = (i % 31) * .341f + j * 2.39996323f;
      auto d = t * (cosf(a) * r) + b * (sinf(a) * r) + n * sqrtf(1 - q);
      RTCRay ray = {p.x, p.y, p.z, .00015f, d.x, d.y, d.z, 0, reach, ~0u, 0, 0};
      rtcOccluded1(scene, &ray);
      hits += ray.tfar < 0;
    }
    ao[i] = 1.f - float(hits) / samples;
  }
  rtcReleaseScene(scene);
  rtcReleaseDevice(device);
}
struct UV {
  float x, y;
};
extern "C" void chart(int size, int tris, int channels, int margin, UV *uv,
                      int *idx, float *data, float *out) {
  vector<unsigned char> filled(size * size, 0);
  for (int i = 0; i < tris; ++i) {
    int j = idx[3 * i], k = idx[3 * i + 1], l = idx[3 * i + 2];
    auto a = uv[j], b = uv[k], c = uv[l];
    float D = (b.x - a.x) * (c.y - a.y) - (c.x - a.x) * (b.y - a.y);
    if (abs(D) < 1.e-13f)
      continue;
    int x0 = max(0, int(min({a.x, b.x, c.x}) * size)),
        x1 = min(size - 1, int(max({a.x, b.x, c.x}) * size));
    int y0 = max(0, int(min({a.y, b.y, c.y}) * size)),
        y1 = min(size - 1, int(max({a.y, b.y, c.y}) * size));
    for (int y = y0; y <= y1; ++y)
      for (int x = x0; x <= x1; ++x) {
        float dx = (x + .5f) / size - a.x, dy = (y + .5f) / size - a.y;
        float v = (dx * (c.y - a.y) - dy * (c.x - a.x)) / D,
              w = (dy * (b.x - a.x) - dx * (b.y - a.y)) / D, u = 1 - v - w;
        if (min({u, v, w}) < -.00001f)
          continue;
        int q = y * size + x;
        for (int h = 0; h < channels; ++h)
          out[q * channels + h] = u * data[j * channels + h] +
                                  v * data[k * channels + h] +
                                  w * data[l * channels + h];
        filled[q] = 1;
      }
  }
  // Extend border texels for mipmaps without crossing other islands.
  vector<int> fifo;
  for (int y = 0; y < size; ++y)
    for (int x = 0; x < size; ++x) {
      int q = y * size + x;
      if (filled[q] &&
          ((x && !filled[q - 1]) || (x < size - 1 && !filled[q + 1]) ||
           (y && !filled[q - size]) || (y < size - 1 && !filled[q + size])))
        fifo.push_back(q);
    }
  for (int m = 0; m < margin; ++m) {
    vector<int> next;
    for (int q : fifo) {
      int x = q % size, y = q / size;
      for (int r : {x ? q - 1 : q, x < size - 1 ? q + 1 : q, y ? q - size : q,
                    y < size - 1 ? q + size : q}) {
        if (filled[r])
          continue;
        filled[r] = 1;
        next.push_back(r);
        memcpy(out + r * channels, out + q * channels,
               channels * sizeof(float));
      }
    }
    fifo.swap(next);
  }
}
