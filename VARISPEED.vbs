Option Explicit

Dim shell, fso, root, launcher, cmd, checkArgs, python, status
Set shell = CreateObject("WScript.Shell")
Set fso = CreateObject("Scripting.FileSystemObject")
root = fso.GetParentFolderName(WScript.ScriptFullName)
launcher = fso.BuildPath(root, "launcher.py")

If Not fso.FileExists(launcher) Then
  MsgBox "Extraia o ZIP inteiro para uma pasta antes de abrir o VARISPEED.", vbCritical, "VARISPEED"
  WScript.Quit 1
End If

' Download pronto: o Python vem em runtime\python e nada precisa estar
' instalado. pythonw.exe abre o launcher sem console.
Dim bundled
bundled = fso.BuildPath(root, "runtime\python\pythonw.exe")
If fso.FileExists(bundled) Then
  On Error Resume Next
  shell.Run """" & bundled & """ """ & launcher & """", 0, False
  If Err.Number <> 0 Then
    Err.Clear
    MsgBox "Nao foi possivel iniciar o VARISPEED.", vbCritical, "VARISPEED"
    WScript.Quit 1
  End If
  WScript.Quit 0
End If

' Valida o runtime sem exibir console. Isso evita falha silenciosa quando o
' Python Install Manager existe, mas nenhum Python 3 compativel esta instalado.
checkArgs = " -c ""import sys; raise SystemExit(0 if sys.version_info >= (3,11) else 1)"""
On Error Resume Next
python = "py -3"
status = 1
status = shell.Run(python & checkArgs, 0, True)
If Err.Number <> 0 Or status <> 0 Then
  ' Sem o py, tenta o python do PATH.
  Err.Clear
  python = "python"
  status = 1
  status = shell.Run(python & checkArgs, 0, True)
End If
If Err.Number <> 0 Or status <> 0 Then
  Err.Clear
  MsgBox "Python 3.11 ou superior nao foi encontrado." & vbCrLf & _
         "Esta pasta tem so o codigo, sem o Python." & vbCrLf & vbCrLf & _
         "No Prompt de Comando, use por exemplo:" & vbCrLf & _
         "py install 3.13" & vbCrLf & _
         "py -3.13 --version", vbCritical, "VARISPEED"
  WScript.Quit 1
End If
Err.Clear

' Executa o launcher com a janela do console oculta.
cmd = python & " """ & launcher & """"
shell.Run cmd, 0, False
If Err.Number <> 0 Then
  Err.Clear
  MsgBox "Nao foi possivel iniciar o launcher do VARISPEED.", vbCritical, "VARISPEED"
  WScript.Quit 1
End If
On Error GoTo 0
