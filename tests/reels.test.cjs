const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const context = { window: {}, URL };
vm.runInNewContext(fs.readFileSync(require.resolve('../reels.js'), 'utf8'), context);
const { parseClip } = context.window.HmtReels;

test('YouTube-länkar får en säker inbäddningsadress utan delningsparametrar', () => {
  for (const url of ['youtu.be/abcd1234_Z-', 'm.youtube.com/watch?v=abcd1234_Z-', 'www.youtube.com/shorts/abcd1234_Z-']) {
    const clip = parseClip('https://' + url + (url.includes('?') ? '&' : '?') + 'si=test');
    assert.equal(clip.src, 'https://www.youtube-nocookie.com/embed/abcd1234_Z-');
    assert.equal(clip.layout, url.includes('shorts') ? 'vertical' : '');
    assert.equal(parseClip(clip.url).src, clip.src);
  }
});

test('Instagram och TikTok får rätt spelare och kortlänkar identifieras', () => {
  assert.equal(parseClip('https://www.instagram.com/reels/Ab_cd-123/?igsh=abc').src, 'https://www.instagram.com/reel/Ab_cd-123/embed/');
  assert.equal(parseClip('https://www.tiktok.com/@kim/video/1234567890123456789?is_copy_url=1').src, 'https://www.tiktok.com/player/v1/1234567890123456789?autoplay=0');
  assert.equal(parseClip('https://vm.tiktok.com/Ztest123/').short, true);
});

test('godtyckliga spelare, fel domäner och ogiltiga id:n nekas', () => {
  for (const url of ['javascript:alert(1)', 'https://youtube.com.example.org/watch?v=abcd1234_Z-', 'https://www.instagram.com/', 'https://youtu.be/short', 'https://example.org/@name/video/12345678901', 'https://youtube.com/watch?v=abc%22%20onload', 'https://instagram.com/reel/test%2Fmalformed/', 'https://user@youtu.be/abcd1234_Z-']) {
    assert.equal(parseClip(url), null);
  }
});
