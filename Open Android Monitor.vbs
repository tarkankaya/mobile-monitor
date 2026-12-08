Option Explicit

Dim shell, fileSystem, appFolder, launcher, command
Set shell = CreateObject("WScript.Shell")
Set fileSystem = CreateObject("Scripting.FileSystemObject")

appFolder = fileSystem.GetParentFolderName(WScript.ScriptFullName)
launcher = fileSystem.BuildPath(appFolder, "Open Android Monitor.ps1")
command = "powershell.exe -NoLogo -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File """ & launcher & """"

' Start the local service invisibly; the helper opens the default web browser.
shell.Run command, 0, False

