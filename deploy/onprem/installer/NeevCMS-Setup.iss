; NeevCMS-Setup.exe: the one-click installer for an on-prem Neev CMS server.
; It asks what to do (new server, reconnect after a Windows reinstall, restore from a backup, move from C: to D:),
; copies the installer files to <drive>\NeevCMS\installer and starts Install-NeevCMS.ps1 there, elevated, in its own
; window (that window asks the remaining questions and does the work; it can carry on across a restart).
;
; Built by .github/workflows/release-onprem.yml:   iscc /DAppVersion=v1.2.3 deploy\onprem\installer\NeevCMS-Setup.iss
; Locally (Inno Setup 6):                           "C:\Program Files (x86)\Inno Setup 6\ISCC.exe" /DAppVersion=v0.0.0-local NeevCMS-Setup.iss

#ifndef AppVersion
  #define AppVersion "v0.0.0-local"
#endif

[Setup]
AppId={{6F1B7C2E-3D4A-4E5F-9A8B-1E2E7C3500A1}
AppName=Neev CMS Server
AppVersion={#AppVersion}
AppPublisher=Neev CMS
DefaultDirName={code:DefaultRoot}\installer
DirExistsWarning=no
DisableProgramGroupPage=yes
DisableReadyPage=no
Uninstallable=no
PrivilegesRequired=admin
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
OutputDir=..\..\..\dist
OutputBaseFilename=NeevCMS-Setup-{#AppVersion}
Compression=lzma2
SolidCompression=yes
WizardStyle=modern
MinVersion=10.0.19041

[Messages]
SelectDirLabel3=The installer files go into this folder. Keep it on D: (not C:): the server's data is kept next to it, in the NeevCMS folder, so that it survives a Windows reinstall.
FinishedLabelNoIcons=The setup window that opened is doing the work now. Follow it until it says Done. It may restart the computer once and carry on after you sign in.

[Files]
Source: "Install-NeevCMS.ps1"; DestDir: "{app}"; Flags: ignoreversion
Source: "NeevBundle.ps1"; DestDir: "{app}"; Flags: ignoreversion
Source: "setup-linux.sh"; DestDir: "{app}"; Flags: ignoreversion
Source: "README.md"; DestDir: "{app}"; Flags: ignoreversion
Source: "..\docker-compose.yml"; DestDir: "{app}"; Flags: ignoreversion
Source: "..\.env.onprem.example"; DestDir: "{app}"; Flags: ignoreversion
Source: "..\update.sh"; DestDir: "{app}"; Flags: ignoreversion
Source: "..\backup.sh"; DestDir: "{app}"; Flags: ignoreversion
Source: "..\restore.sh"; DestDir: "{app}"; Flags: ignoreversion
Source: "..\switch-to-local-storage.sh"; DestDir: "{app}"; Flags: ignoreversion
Source: "..\Update-NeevCMS.bat"; DestDir: "{app}"; Flags: ignoreversion
Source: "..\Run-NeevDailyJob.bat"; DestDir: "{app}"; Flags: ignoreversion
Source: "..\Run-NeevUpdateCheck.bat"; DestDir: "{app}"; Flags: ignoreversion
Source: "..\Run-NeevBackup.bat"; DestDir: "{app}"; Flags: ignoreversion

[Run]
Filename: "{sys}\WindowsPowerShell\v1.0\powershell.exe"; Parameters: "{code:PsArgs}"; WorkingDir: "{app}"; Flags: nowait

[Code]
var
  ModePage: TInputOptionWizardPage;
  FilePage: TInputFileWizardPage;

function DefaultRoot(Param: String): String;
begin
  if DirExists('D:\') then Result := 'D:\NeevCMS' else Result := ExpandConstant('{sd}') + '\NeevCMS';
end;

function ModeName(): String;
begin
  case ModePage.SelectedValueIndex of
    0: Result := 'New';
    1: Result := 'Reconnect';
    2: Result := 'Restore';
  else
    Result := 'MoveToDrive';
  end;
end;

function ChosenDrive(): String;
begin
  Result := Copy(ExtractFileDrive(ExpandConstant('{app}')), 1, 2);
end;

function OnSystemDrive(): Boolean;
begin
  Result := CompareText(ChosenDrive(), Copy(ExpandConstant('{sd}'), 1, 2)) = 0;
end;

procedure InitializeWizard;
begin
  ModePage := CreateInputOptionPage(wpWelcome, 'What do you want to do?', 'Choose one, then click Next.', '', True, False);
  ModePage.Add('New server: install Neev CMS for a customer (you need the customer kit, a .neevkit file)');
  ModePage.Add('Reconnect: Windows was reinstalled and the NeevCMS folder on D: is still there (nothing is lost)');
  ModePage.Add('Restore: bring the server back from a backup (a .neevbak file, e.g. on the external drive)');
  ModePage.Add('Move: this server was installed on C: the old way; move it to D:');
  ModePage.SelectedValueIndex := 0;

  FilePage := CreateInputFilePage(wpSelectDir, 'Choose the file', '', '');
  FilePage.Add('File:', 'Neev CMS files (*.neevkit;*.neevbak)|*.neevkit;*.neevbak|All files|*.*', '');
end;

function ShouldSkipPage(PageID: Integer): Boolean;
begin
  Result := (PageID = FilePage.ID) and ((ModePage.SelectedValueIndex = 1) or (ModePage.SelectedValueIndex = 3));
end;

procedure CurPageChanged(CurPageID: Integer);
begin
  if CurPageID = FilePage.ID then
  begin
    if ModePage.SelectedValueIndex = 0 then
      FilePage.SubCaptionLabel.Caption := 'Choose the customer kit (.neevkit) made for this customer. Its passphrase is asked for in the next window.'
    else
      FilePage.SubCaptionLabel.Caption := 'Choose the backup (.neevbak) to bring back, normally the newest one. Its passphrase (on the recovery sheet) is asked for in the next window.';
  end;
end;

function NextButtonClick(CurPageID: Integer): Boolean;
begin
  Result := True;
  if (CurPageID = wpSelectDir) and OnSystemDrive() then
    Result := MsgBox('This folder is on ' + ChosenDrive() + ', the Windows drive. If Windows ever has to be reinstalled, the server and its data on this drive are wiped too.' + #13#10#13#10 +
      'Use another drive (for example D:) if this computer has one. Continue on ' + ChosenDrive() + ' anyway?', mbConfirmation, MB_YESNO) = IDYES;
  if (CurPageID = FilePage.ID) and not FileExists(FilePage.Values[0]) then
  begin
    MsgBox('Choose the file first.', mbError, MB_OK);
    Result := False;
  end;
end;

function PsArgs(Param: String): String;
begin
  Result := '-NoProfile -ExecutionPolicy Bypass -NoExit -File "' + ExpandConstant('{app}') + '\Install-NeevCMS.ps1" -Mode ' + ModeName() + ' -Drive ' + ChosenDrive();
  if ModePage.SelectedValueIndex = 0 then Result := Result + ' -Kit "' + FilePage.Values[0] + '"';
  if ModePage.SelectedValueIndex = 2 then Result := Result + ' -BackupFile "' + FilePage.Values[0] + '"';
  if OnSystemDrive() then Result := Result + ' -AllowSystemDrive';
  { the app version installed is the release this .exe was built from (a local build lets the kit say) }
  if Pos('v0.0.0', '{#AppVersion}') <> 1 then Result := Result + ' -Release {#AppVersion}';
end;
