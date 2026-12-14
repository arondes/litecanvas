import { spawn } from 'child_process';
import { createRequire } from 'module';
import path from 'path';
import { fileURLToPath } from 'url';

const require = createRequire(import.meta.url);
const mode = process.argv[2] || 'dev';
const isWin = process.platform === 'win32';
const npmCmd = isWin ? 'npm.cmd' : 'npm';

function hasPackage(name) {
  try {
    require.resolve(`${name}/package.json`, { paths: [process.cwd()] });
    return true;
  } catch {
    try {
      require.resolve(name, { paths: [process.cwd()] });
      return true;
    } catch {
      return false;
    }
  }
}

export function resolvePackageBin(pkgName, preferredName) {
  const pkgJsonPath = require.resolve(`${pkgName}/package.json`, {
    paths: [process.cwd()],
  });
  const pkg = require(pkgJsonPath);
  const binRel =
    typeof pkg.bin === 'string'
      ? pkg.bin
      : (preferredName && pkg.bin?.[preferredName]) || Object.values(pkg.bin || {})[0];
  if (!binRel) {
    throw new Error(`无法从 ${pkgName}/package.json 解析可执行入口`);
  }
  return path.resolve(path.dirname(pkgJsonPath), binRel);
}

function runCommand(cmd, args) {
  return new Promise((resolve) => {
    const needsShell = isWin && /\.(cmd|bat)$/i.test(cmd);
    const child = spawn(cmd, args, {
      stdio: 'inherit',
      shell: needsShell,
      windowsHide: false,
    });
    child.on('exit', (code) => resolve(code ?? 1));
    child.on('error', (err) => {
      console.error(`[LiteCanvas] 执行命令失败 (${cmd}):`, err?.message || err);
      resolve(1);
    });
  });
}

async function main() {
  if (mode === 'setup') {
    const code = await runCommand(npmCmd, [
      'install',
      '-D',
      'electron',
      'electron-builder',
    ]);
    process.exit(code);
  }

  if (mode === 'dev') {
    if (!hasPackage('electron')) {
      console.error(
        '[LiteCanvas] 未检测到本地 electron 运行时，请先执行: npm install -D electron'
      );
      process.exit(1);
    }
    const concurrentlyCli = resolvePackageBin('concurrently', 'concurrently');
    const waitOnCli = resolvePackageBin('wait-on', 'wait-on');
    let electronLauncher;
    try {
      const electronBin = resolvePackageBin('electron', 'electron');
      electronLauncher = `"${process.execPath}" "${electronBin}" .`;
    } catch {
      const electronBinCmd = path.join(
        process.cwd(),
        'node_modules',
        '.bin',
        isWin ? 'electron.cmd' : 'electron'
      );
      electronLauncher = `"${electronBinCmd}" .`;
    }
    const waitCmd = `"${process.execPath}" "${waitOnCli}" http://127.0.0.1:3000 && ${electronLauncher}`;
    const code = await runCommand(process.execPath, [
      concurrentlyCli,
      `${npmCmd} run dev`,
      waitCmd,
    ]);
    process.exit(code);
  }

  if (mode === 'pack' || mode === 'build') {
    if (!hasPackage('electron') || !hasPackage('electron-builder')) {
      console.error(
        '[LiteCanvas] 未检测到本地桌面打包依赖，请先执行: npm install -D electron electron-builder'
      );
      process.exit(1);
    }
    const buildCode = await runCommand(npmCmd, ['run', 'build']);
    if (buildCode !== 0) process.exit(buildCode);
    const builderArgs = mode === 'pack' ? ['--win', '--dir'] : ['--win'];
    let packCode;
    try {
      const builderJsCli = resolvePackageBin('electron-builder', 'electron-builder');
      packCode = await runCommand(process.execPath, [builderJsCli, ...builderArgs]);
    } catch {
      const builderBin = path.join(
        process.cwd(),
        'node_modules',
        '.bin',
        isWin ? 'electron-builder.cmd' : 'electron-builder'
      );
      packCode = await runCommand(builderBin, builderArgs);
    }
    process.exit(packCode);
  }

  console.error(`[LiteCanvas] 未知命令模式: ${mode}`);
  process.exit(1);
}

const isDirectExecution =
  typeof process.argv[1] === 'string' &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isDirectExecution) {
  main();
}

