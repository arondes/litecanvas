import { execFileSync, spawnSync } from 'child_process';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const addonOut = path.join(__dirname, 'litecanvas_libraw.node');
const buildReleaseOut = path.join(__dirname, 'build', 'Release', 'litecanvas_libraw.node');

function toGypPosixPath(rawPath) {
  return String(rawPath || '').replace(/\\/g, '/').replace(/\/+$/, '');
}

function hasLibRawSdk() {
  if (process.env.LIBRAW_ROOT && fs.existsSync(process.env.LIBRAW_ROOT)) {
    return true;
  }
  const commonHeaders = [
    '/usr/include/libraw/libraw.h',
    '/usr/local/include/libraw/libraw.h',
    '/opt/homebrew/include/libraw/libraw.h',
    'C:/LibRaw/include/libraw/libraw.h',
  ];
  if (commonHeaders.some((p) => fs.existsSync(p))) {
    return true;
  }
  const pkg = spawnSync('pkg-config', ['--exists', 'libraw'], { stdio: 'ignore' });
  if (pkg.status === 0) return true;
  const pkgR = spawnSync('pkg-config', ['--exists', 'libraw_r'], { stdio: 'ignore' });
  return pkgR.status === 0;
}

if (!hasLibRawSdk()) {
  console.log(
    '[LiteCanvas] 未检测到本机 LibRaw C++ 开发头文件 (libraw/libraw.h)，已跳过 litecanvas_libraw.node 编译。'
  );
  console.log(
    '[LiteCanvas] 桌面端将在运行时按优先级自动尝试: litecanvas_libraw.node -> 多线程 dcraw_emu (OpenMP + SIMD) -> 内置 dcraw -> 内嵌预览。'
  );
  process.exit(0);
}

try {
  const buildEnv = { ...process.env };
  if (buildEnv.LIBRAW_ROOT) {
    buildEnv.LIBRAW_ROOT = toGypPosixPath(buildEnv.LIBRAW_ROOT);
  }
  const gypCmd = process.platform === 'win32' ? 'node-gyp.cmd' : 'node-gyp';
  execFileSync(gypCmd, ['rebuild', `--directory=${toGypPosixPath(__dirname)}`], {
    stdio: 'inherit',
    shell: process.platform === 'win32',
    env: buildEnv,
  });
  if (fs.existsSync(buildReleaseOut)) {
    fs.copyFileSync(buildReleaseOut, addonOut);
    console.log(`[LiteCanvas] 原生 C++ Node-API RAW 解码插件构建完成: ${addonOut}`);
  }
} catch (err) {
  console.error(
    '[LiteCanvas] 原生 C++ Node-API 插件编译失败:',
    err instanceof Error ? err.message : String(err)
  );
  process.exit(1);
}
