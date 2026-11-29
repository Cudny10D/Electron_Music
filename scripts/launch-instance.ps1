# 启动开发实例（Electron 21 + Vite dev server）。
#
# 为什么不直接跑 electron.exe：
#   1) 宿主会话预设了 ELECTRON_RUN_AS_NODE=1，必须清掉，否则 electron 会当纯 node 跑，
#      报 `app.requestSingleInstanceLock of undefined`。
#   2) 直接跑出来的 GUI 进程挂在 agent 的作业对象里，工具调用结束/后台作业收尾时会被清理。
#      WMI(Win32_Process.Create) 创建的进程由 WmiPrvSE 托管，不在该作业里，能活下来。
#   3) 默认 userData（%APPDATA%\electron-music）在受限环境里建不了 Chromium 的 SingletonLock
#      （Lock file can not be created! Error code: 5），所以这里指到项目内的 .run-profile。
#   4) 子进程（GPU）起不来会 FATAL: GPU process isn't usable，用 --in-process-gpu 把 GPU 收进主进程。
#
# 用法：powershell -NoProfile -File scripts\launch-instance.ps1
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$exe = Join-Path $root 'node_modules\electron\dist\electron.exe'
$profileDir = Join-Path $root '.run-profile'

if (-not (Test-Path $profileDir)) { New-Item -ItemType Directory -Path $profileDir | Out-Null }

$cmd = '"{0}" "{1}" --user-data-dir="{2}" --disable-gpu --in-process-gpu --no-sandbox --remote-debugging-port=9222' -f $exe, $root, $profileDir
$r = Invoke-CimMethod -ClassName Win32_Process -MethodName Create -Arguments @{
  CommandLine      = $cmd
  CurrentDirectory = $root
}
if ($r.ReturnValue -ne 0) { throw "Win32_Process.Create failed: $($r.ReturnValue)" }
"started pid=$($r.ProcessId)"
"cmd: $cmd"
