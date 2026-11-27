[CmdletBinding(SupportsShouldProcess)]
param(
    [Parameter(Mandatory = $true)]
    [ValidateSet('Enable', 'Restore')]
    [string] $Action,

    [string] $ShortcutPath = (Join-Path ([Environment]::GetFolderPath('DesktopDirectory')) 'Antigravity.lnk'),

    [string] $NodePath,

    [string] $Locale
)

$ErrorActionPreference = 'Stop'

$path = (Resolve-Path -LiteralPath $ShortcutPath).ProviderPath
if ([IO.Path]::GetExtension($path) -ne '.lnk') {
    throw '请选择一个已有的 Antigravity .lnk 快捷方式。'
}
$backup = "$path.original"

if ($Action -eq 'Restore') {
    if (-not (Test-Path -LiteralPath $backup -PathType Leaf)) {
        throw '找不到这个快捷方式的原始备份。'
    }

    if ($PSCmdlet.ShouldProcess($path, '恢复原来的 Antigravity 快捷方式')) {
        [IO.File]::Copy($backup, $path, $true)
        [IO.File]::Delete($backup)
    }
    return
}

if (Test-Path -LiteralPath $backup) {
    throw '这个快捷方式已有备份；如需重新设置，请先执行 Restore。'
}
$node = if ($NodePath) {
    (Resolve-Path -LiteralPath $NodePath).ProviderPath
} else {
    (Get-Command node.exe -CommandType Application -ErrorAction Stop).Source
}

& $node -e "process.exit(typeof WebSocket === 'function' && typeof Promise.withResolvers === 'function' ? 0 : 1)"
if ($LASTEXITCODE -ne 0) {
    throw '需要 Node.js 22.4 或更新版本，可以通过 -NodePath 指定 node.exe。'
}

$cli = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '../src/cli.js')).ProviderPath
$localeArgument = ''
if ($PSBoundParameters.ContainsKey('Locale')) {
    & $node $cli --help "--locale=$Locale" | Out-Null
    if ($LASTEXITCODE -ne 0) {
        throw '无法选择指定语言，未修改快捷方式。'
    }
    $localeArgument = ' --locale ' + $Locale
}
$shell = New-Object -ComObject WScript.Shell
$link = $shell.CreateShortcut($path)
$original = $link.TargetPath
if ([IO.Path]::GetFileName($original) -ne 'Antigravity.exe' -or -not (Test-Path -LiteralPath $original -PathType Leaf)) {
    throw '这个快捷方式没有直接指向已安装的 Antigravity.exe，未修改。'
}
if ($link.Arguments) {
    throw '原快捷方式带有启动参数；为避免丢失这些参数，未修改。'
}

if ($PSCmdlet.ShouldProcess($path, '备份快捷方式并改为 Antigravity 多语言入口')) {
    [IO.File]::Copy($path, $backup)
    # 原快捷方式没指定图标时，显式保留客户端的图标，不改成 Node.js 的图标。
    if (-not $link.IconLocation -or $link.IconLocation -eq ',0') {
        $link.IconLocation = "$original,0"
    }
    $link.TargetPath = $node
    $link.Arguments = ('"{0}" --exe "{1}"' -f $cli, $original) + $localeArgument
    $link.WindowStyle = 7
    $link.Save()
}
