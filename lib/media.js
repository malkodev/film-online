// Работа с видеофайлами через ffmpeg/ffprobe.
import { spawn, execFile } from 'node:child_process';
import { promisify } from 'node:util';
import fs from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';

const run = promisify(execFile);

function findTool(name) {
  const dirs = [...(process.env.PATH || '').split(path.delimiter), '/opt/homebrew/bin', '/usr/local/bin'];
  return dirs.filter(Boolean).map((d) => path.join(d, name)).find((p) => existsSync(p)) || null;
}
const FFMPEG = findTool('ffmpeg');
const FFPROBE = findTool('ffprobe');
export const hasFfmpeg = Boolean(FFMPEG && FFPROBE);

const LANG = {
  rus: 'Русский', ru: 'Русский', eng: 'Английский', en: 'Английский', ukr: 'Украинский', bel: 'Белорусский',
  fre: 'Французский', fra: 'Французский', ger: 'Немецкий', deu: 'Немецкий', spa: 'Испанский', ita: 'Итальянский',
  jpn: 'Японский', kor: 'Корейский', chi: 'Китайский', zho: 'Китайский',
};
const TEXT_SUBS = new Set(['subrip', 'ass', 'ssa', 'mov_text', 'webvtt', 'text']);

function trackLabel(stream, n) {
  const lang = stream.tags?.language;
  const parts = [LANG[lang] || (lang && lang !== 'und' ? lang : null), stream.tags?.title].filter(Boolean);
  return parts.join(' · ') || `Дорожка ${n + 1}`;
}

export function describe(probe, ext) {
  const streams = probe.streams || [];
  const video = streams.find((s) => s.codec_type === 'video' && !s.disposition?.attached_pic);
  const audio = streams.filter((s) => s.codec_type === 'audio');
  const mp4 = ['.mp4', '.m4v', '.mov'].includes(ext);
  const webm = ext === '.webm';
  const h264 = video?.codec_name === 'h264' && ['yuv420p', 'yuvj420p'].includes(video.pix_fmt);
  const videoOk = (mp4 && h264) || (webm && ['vp8', 'vp9', 'av1'].includes(video?.codec_name));
  const audioOk = (s) => (mp4 ? ['aac', 'mp3'] : ['opus', 'vorbis']).includes(s.codec_name);
  const main = Math.max(0, audio.findIndex((s) => s.disposition?.default));
  return {
    duration: Number(probe.format?.duration) || 0,
    width: video?.width || 0,
    height: video?.height || 0,
    videoIndex: video?.index ?? null,
    copyVideo: h264 ? 'h264' : video?.codec_name === 'hevc' ? 'hevc' : null,
    direct: Boolean(video && videoOk && (!audio.length || audioOk(audio[main]))),
    defaultAudio: main,
    audio: audio.map((s, n) => ({ index: s.index, label: trackLabel(s, n), lang: s.tags?.language || null })),
    subs: streams.filter((s) => s.codec_type === 'subtitle' && TEXT_SUBS.has(s.codec_name))
      .map((s, n) => ({ index: s.index, label: trackLabel(s, n), lang: s.tags?.language || null })),
  };
}

export async function probe(file) {
  const { stdout } = await run(FFPROBE, ['-v', 'error', '-show_format', '-show_streams', '-of', 'json', file],
    { maxBuffer: 16e6, timeout: 30000 });
  return describe(JSON.parse(stdout), path.extname(file).toLowerCase());
}

// Видео без перекодирования можно начать только с ключевого кадра, поэтому ищем ближайший слева.
export async function keyframeBefore(file, info, t) {
  if (t <= 0) return 0;
  const { stdout } = await run(FFPROBE, ['-v', 'error', '-select_streams', String(info.videoIndex),
    '-read_intervals', `${t}%+#1`, '-show_entries', 'packet=pts_time', '-of', 'csv=p=0', file], { timeout: 30000 });
  const k = parseFloat(stdout);
  return Number.isFinite(k) && k >= 0 && k <= t ? k : t;
}

export const canCopy = (info, hevc) => info.copyVideo === 'h264' || (info.copyVideo === 'hevc' && hevc);

export function streamArgs(file, info, { audio, start, hevc, height }) {
  const args = ['-v', 'error', '-nostdin'];
  // Небольшой запас, чтобы из-за округления не попасть на предыдущий ключевой кадр.
  if (start > 0) args.push('-ss', (start + 0.002).toFixed(3));
  args.push('-i', file, '-map', `0:${info.videoIndex}`);
  const track = info.audio[audio] || info.audio[info.defaultAudio];
  if (track) args.push('-map', `0:${track.index}`, '-c:a', 'aac', '-ac', '2', '-b:a', '192k', '-af', 'aresample=async=1');
  const lower = height && height < info.height;
  if (canCopy(info, hevc) && !lower) {
    args.push('-c:v', 'copy');
    if (info.copyVideo === 'hevc') args.push('-tag:v', 'hvc1');
  } else {
    args.push('-c:v', 'libx264', '-preset', 'veryfast', '-crf', '21', '-pix_fmt', 'yuv420p',
      '-vf', lower ? `scale=-2:${height}` : "scale='min(1920,iw)':-2", '-g', '60');
  }
  args.push('-sn', '-dn', '-map_metadata', '-1', '-map_chapters', '-1',
    '-movflags', 'frag_keyframe+empty_moov+default_base_moof', '-f', 'mp4', 'pipe:1');
  return args;
}

export function stream(file, info, options, res) {
  const child = spawn(FFMPEG, streamArgs(file, info, options), { stdio: ['ignore', 'pipe', 'pipe'] });
  let log = '';
  child.stderr.on('data', (d) => { log = (log + d).slice(-2000); });
  child.on('error', () => res.destroy());
  child.on('close', (code) => {
    if (code && !res.destroyed) console.error(`ffmpeg: ${log.trim()}`);
  });
  res.on('close', () => child.kill('SIGKILL'));
  res.writeHead(200, { 'Content-Type': 'video/mp4', 'Cache-Control': 'no-store' });
  child.stdout.pipe(res);
}

export async function extractSubs(file, index) {
  const { stdout } = await run(FFMPEG, ['-v', 'error', '-nostdin', '-i', file, '-map', `0:${index}`, '-f', 'webvtt', 'pipe:1'],
    { maxBuffer: 32e6, timeout: 180000 });
  return stdout;
}

export function decodeText(buffer) {
  if (buffer[0] === 0xff && buffer[1] === 0xfe) return new TextDecoder('utf-16le').decode(buffer);
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(buffer);
  } catch {
    return new TextDecoder('windows-1251').decode(buffer); // старые русские субтитры
  }
}

export async function makeThumb(file, info, target) {
  await fs.mkdir(path.dirname(target), { recursive: true });
  const at = Math.min(info.duration * 0.2, 600).toFixed(1);
  await run(FFMPEG, ['-v', 'error', '-nostdin', '-y', '-ss', at, '-i', file, '-map', `0:${info.videoIndex}`,
    '-frames:v', '1', '-vf', 'scale=640:-2', target], { timeout: 30000 });
}
