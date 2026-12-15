' Runs OA Approve in the background without a console window.
' Usage: wscript.exe run-hidden.vbs "path\to\node.exe" "path\to\oa-approve.js" args...
Set sh = CreateObject("WScript.Shell")
cmd = ""
For i = 0 To WScript.Arguments.Count - 1
  cmd = cmd & " """ & WScript.Arguments(i) & """"
Next
sh.Run Trim(cmd), 0, False
