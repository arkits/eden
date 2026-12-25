// UV rasterization of arbitrary varyings. Samples are at pixel centres.
#include <algorithm>
#include <cmath>
extern "C" void bake(const int W, const int H, const int N, const int D, const int *tris, const float *uv,
                     const float *values, float *dst) {
    for (int i = 0; i < N; ++i) {
        int a = tris[3 * i], b = tris[3 * i + 1], c = tris[3 * i + 2];
        float ax = uv[2 * a] * W - .5f, ay = uv[2 * a + 1] * H - .5f;
        float bx = uv[2 * b] * W - .5f, by = uv[2 * b + 1] * H - .5f;
        float cx = uv[2 * c] * W - .5f, cy = uv[2 * c + 1] * H - .5f;
        float det = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
        if (std::abs(det) < 1.e-9f)
            continue;
        int x0 = std::max(0, int(std::min({ax, bx, cx}))), x1 = std::min(W - 1, int(std::max({ax, bx, cx})));
        int y0 = std::max(0, int(std::min({ay, by, cy}))), y1 = std::min(H - 1, int(std::max({ay, by, cy})));
        for (int y = y0; y <= y1; ++y)
            for (int x = x0; x <= x1; ++x) {
                float B = ((x - ax) * (cy - ay) - (y - ay) * (cx - ax)) / det;
                float C = ((bx - ax) * (y - ay) - (by - ay) * (x - ax)) / det;
                float A = 1 - B - C;
                if (A < -.00001f || B < -.00001f || C < -.00001f)
                    continue;
                float *pixel = dst + (y * W + x) * D;
                for (int k = 0; k < D; k++)
                    pixel[k] = A * values[a * D + k] + B * values[b * D + k] + C * values[c * D + k];
            }
    }
}
