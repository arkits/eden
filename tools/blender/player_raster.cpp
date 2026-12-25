// Small offline orthographic contact-sheet renderer. Inputs are posed glTF
// attributes.
#include <algorithm>
#include <cmath>
using namespace std;
struct Vertex {
  float x, y, z, nx, ny, nz, r, g, b, u, v;
};
extern "C" void raster(int W, int H, unsigned char *rgb, float *depth,
                       const Vertex *vertices, int count, const int *ids,
                       int tw, int th, const unsigned char *tex) {
  for (int i = 0; i < count; i++) {
    auto a = vertices[ids[i * 3]], b = vertices[ids[i * 3 + 1]],
         c = vertices[ids[i * 3 + 2]];
    float det = (b.x - a.x) * (c.y - a.y) - (c.x - a.x) * (b.y - a.y);
    if (abs(det) < .00001)
      continue;
    int x0 = max(0, (int)min({a.x, b.x, c.x})),
        x1 = min(W - 1, (int)max({a.x, b.x, c.x}));
    int y0 = max(0, (int)min({a.y, b.y, c.y})),
        y1 = min(H - 1, (int)max({a.y, b.y, c.y}));
    for (int y = y0; y <= y1; y++)
      for (int x = x0; x <= x1; x++) {
        float B = ((x - a.x) * (c.y - a.y) - (y - a.y) * (c.x - a.x)) / det;
        float C = ((y - a.y) * (b.x - a.x) - (x - a.x) * (b.y - a.y)) / det,
              A = 1 - B - C;
        if (A < 0 || B < 0 || C < 0)
          continue;
#define INTERP(k) (A * a.k + B * b.k + C * c.k)
        int p = x + W * y;
        float z = INTERP(z);
        if (z < depth[p])
          continue;
        depth[p] = z;
        float nx = INTERP(nx), ny = INTERP(ny), nz = INTERP(nz),
              l = 1 / sqrtf(nx * nx + ny * ny + nz * nz + .00001f);
        if (nz < 0)
          l = -l;
        nx *= l;
        ny *= l;
        nz *= l;
        float light = .36f +
                      .84f * max(0.f, .52f * nz + .71f * ny - .47f * nx) +
                      .56f * max(0.f, .8f * nx + .48f * ny - .38f * nz);
        float spec =
            13 * powf(max(0.f, .88f * nz + .396f * ny - .259f * nx), 42);
        float tint[3] = {INTERP(r), INTERP(g), INTERP(b)};
        int u = clamp(int(INTERP(u) * tw), 0, tw - 1),
            v = clamp(int(INTERP(v) * th), 0, th - 1);
        for (int k = 0; k < 3; k++)
          rgb[p * 3 + k] = clamp(
              ceilf(powf(light * tint[k], .45455f) * tex[3 * (tw * v + u) + k] +
                    spec),
              0.f, 255.f);
      }
  }
}
extern "C" void shade(int W, int H, unsigned char *rgb, float *depth,
                      float scale) {
  for (int y = 0; y < H; y++)
    for (int x = 0; x < W; x++) {
      int p = x + y * W;
      float z = depth[p];
      if (z < -10)
        continue;
      float ao = 0;
      for (int i = 0; i < 18; i++) {
        float r = .0021f * (1 + i);
        int xx = x + int(cosf(i * 2.4f) * r * scale),
            yy = y + int(sinf(i * 2.4f) * r * scale);
        if (xx < 0 || yy < 0 || xx >= W || yy >= H)
          continue;
        float dz = depth[xx + W * yy] - z;
        ao += dz > r * .6f && dz < .11f ? 1 : 0;
      }
      for (int k = 0; k < 3; k++)
        rgb[3 * p + k] *= 1.f - .028f * ao;
    }
}
