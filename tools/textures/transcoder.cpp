// The part of Basis Universal the game needs: a KTX2 picture in, blocks the graphics card can read out.
// Built by transcoder.sh into src/render/basis.wasm. It calls nothing from JavaScript, so no glue code comes with it,
// and none of the code generation that the desktop app's Content-Security-Policy forbids.
#include "basisu_transcoder.h"

#define API(name) __attribute__((export_name(name)))

static basist::ktx2_transcoder picture;

extern "C" {
API("init") void start() { basist::basisu_transcoder_init(); }

/** Open a file already in memory, which has to stay there until the next one is opened. */
API("open") int open_picture(const void* file, uint32_t size) {
	picture.clear();
	return picture.init(file, size) && picture.start_transcoding();
}
API("width") uint32_t width() { return picture.get_width(); }
API("height") uint32_t height() { return picture.get_height(); }
/** Blocks are square: 4, 6 or 8 pixels each way. */
API("block") uint32_t block() { return picture.get_block_width(); }
API("levels") uint32_t levels() { return picture.get_levels(); }

/** Bytes a level takes in a format of basist::transcoder_texture_format. */
API("bytes") uint32_t bytes(uint32_t level, uint32_t format) {
	basist::ktx2_image_level_info i;
	if (!picture.get_image_level_info(i, level, 0, 0)) return 0;
	return basist::basis_compute_transcoded_image_size_in_bytes(
		(basist::transcoder_texture_format)format, i.m_orig_width, i.m_orig_height);
}
API("transcode") int transcode(uint32_t level, uint32_t format, void* to, uint32_t size) {
	const auto f = (basist::transcoder_texture_format)format;
	const uint32_t unit = basist::basis_get_bytes_per_block_or_pixel(f);
	return picture.transcode_image_level(level, 0, 0, to, size / unit, f);
}
}
