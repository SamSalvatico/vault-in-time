[Setup]
AppId={{ACB30060-736C-4EFE-922A-96F2EA45EEB2}
AppName=Vault In Time
AppVersion={#ReleaseVersion}
VersionInfoVersion={#WindowsVersion}
VersionInfoTextVersion={#ReleaseVersion}
VersionInfoProductName=Vault In Time
DefaultDirName={localappdata}\Programs\Vault In Time
DefaultGroupName=Vault In Time
DisableProgramGroupPage=yes
PrivilegesRequired=lowest
ArchitecturesAllowed=x64compatible and not arm64
ArchitecturesInstallIn64BitMode=x64compatible
MinVersion=10.0.22000
OutputDir={#OutputDirectory}
OutputBaseFilename={#OutputName}
SetupIconFile={#SetupIcon}
Compression=lzma2
SolidCompression=yes
CloseApplications=no

[Files]
Source: "{#Payload}\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs createallsubdirs

[Icons]
Name: "{group}\Vault In Time"; Filename: "{app}\bin\node.exe"; Parameters: """{app}\launcher.mjs"""; WorkingDir: "{app}"
Name: "{group}\Recover Vault In Time PIN"; Filename: "{app}\bin\node.exe"; Parameters: """{app}\launcher.mjs"" --recover"; WorkingDir: "{app}"
