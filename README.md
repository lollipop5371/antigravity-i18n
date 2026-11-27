# antigravity-i18n

Windows 上的 Antigravity 桌面客户端非官方多语言启动器。默认简体中文，不修改客户端安装文件。

## 使用原来的桌面图标

1. 安装 **Antigravity 桌面客户端 2.35.2** 和 [Node.js 22.4 或更新版本](https://nodejs.org/en/download)。用 `node --version` 确认已装好，不用运行 `npm install`。
2. 在项目目录打开 PowerShell，运行一次下面的命令，备份并改写原来的 `Antigravity.lnk`：

   ```powershell
   .\scripts\shortcut.ps1 -Action Enable
   ```

3. 从系统托盘彻底退出 Antigravity，再点原来的桌面图标。以后直接点这个图标启动即可。

启用后不要移动项目目录。想恢复原版入口，运行 `.\scripts\shortcut.ps1 -Action Restore`。

## 备用：不改桌面快捷方式

如果快捷方式脚本无法运行，或只想临时试用，退出 Antigravity 后双击 `launch.bat`，也可在 PowerShell 中指定参数：

```powershell
.\launch.bat --list-locales                            # 查看可用语言
.\launch.bat --locale zh-CN                            # 指定语言
.\launch.bat --exe "D:\Apps\Antigravity\Antigravity.exe" # 换成你的实际安装路径
```

客户端版本或文件内容不匹配时不会强行翻译，请用原版入口启动。

[新增语言和版本适配](docs/maintenance.md)
