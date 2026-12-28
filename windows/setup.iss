#ifndef MyVersion
  #error MyVersion is required
#endif

[Setup]
AppId={{98B9B051-9637-49E5-A3F2-F20DFC095468}
AppName=枝图
AppVersion={#MyVersion}
AppVerName=枝图 {#MyVersion}
VersionInfoVersion={#MyVersion}.0
VersionInfoProductName=枝图
VersionInfoDescription=枝图 Windows 安装程序
AppPublisher=Zhitu
AppPublisherURL=https://github.com/xiao8Git/my-xmind
AppUpdatesURL=https://github.com/xiao8Git/my-xmind/releases
DefaultDirName={localappdata}\Programs\Zhitu
DefaultGroupName=枝图
DisableProgramGroupPage=yes
DisableDirPage=auto
PrivilegesRequired=lowest
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
MinVersion=10.0.19041
WizardStyle=modern
SetupIconFile=zhitu.ico
UninstallDisplayIcon={app}\Zhitu.exe
OutputDir=..\release\windows
OutputBaseFilename=Zhitu-Windows-x64-Setup
ChangesAssociations=yes
Compression=lzma2/fast
SolidCompression=yes
CloseApplications=yes
RestartApplications=no
UsePreviousTasks=yes

[Languages]
Name: "zhcn"; MessagesFile: "..\.cache\windows\ChineseSimplified.isl"
Name: "en"; MessagesFile: "compiler:Default.isl"

[Tasks]
Name: "desktopicon"; Description: "{cm:CreateDesktopIcon}"; GroupDescription: "{cm:AdditionalIcons}"; Flags: unchecked

[Files]
Source: "..\.cache\windows\Zhitu\*"; DestDir: "{app}"; Excludes: "*.xmind"; Flags: ignoreversion recursesubdirs createallsubdirs
; Preserve edits to examples across an update, including silent upgrades.
Source: "..\.cache\windows\Zhitu\示例导图\*.xmind"; DestDir: "{app}\示例导图"; Flags: onlyifdoesntexist

[Icons]
Name: "{group}\枝图"; Filename: "{app}\Zhitu.exe"; AppUserModelID: "app.zhitu.mindmap"
Name: "{group}\使用说明"; Filename: "{app}\使用说明.html"
Name: "{group}\示例导图"; Filename: "{app}\示例导图"
Name: "{autodesktop}\枝图"; Filename: "{app}\Zhitu.exe"; AppUserModelID: "app.zhitu.mindmap"; Tasks: desktopicon

[Registry]
; Advertise an Open With choice without changing the user's default association.
Root: HKCU; Subkey: "Software\Classes\Zhitu.Workbook"; ValueType: string; ValueName: ""; ValueData: "枝图思维导图"; Flags: uninsdeletekey
Root: HKCU; Subkey: "Software\Classes\Zhitu.Workbook\DefaultIcon"; ValueType: string; ValueName: ""; ValueData: """{app}\Zhitu.exe"",0"
Root: HKCU; Subkey: "Software\Classes\Zhitu.Workbook\shell\open\command"; ValueType: string; ValueName: ""; ValueData: """{app}\Zhitu.exe"" -- ""%1"""
Root: HKCU; Subkey: "Software\Classes\.xmind\OpenWithProgids"; ValueType: string; ValueName: "Zhitu.Workbook"; ValueData: ""; Flags: uninsdeletevalue
Root: HKCU; Subkey: "Software\Classes\Applications\Zhitu.exe"; ValueType: string; ValueName: "FriendlyAppName"; ValueData: "枝图"; Flags: uninsdeletekey
Root: HKCU; Subkey: "Software\Classes\Applications\Zhitu.exe\shell\open\command"; ValueType: string; ValueName: ""; ValueData: """{app}\Zhitu.exe"" -- ""%1"""
Root: HKCU; Subkey: "Software\Classes\Applications\Zhitu.exe\SupportedTypes"; ValueType: string; ValueName: ".xmind"; ValueData: ""

[Run]
Filename: "{app}\Zhitu.exe"; Description: "{cm:LaunchProgram,枝图}"; Flags: postinstall nowait skipifsilent
