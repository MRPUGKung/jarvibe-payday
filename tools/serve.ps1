# เซิร์ฟเวอร์ไฟล์เล็กๆ สำหรับลองแอปบนเครื่อง: http://localhost:8766/
# (ของจริงใช้ GitHub Pages — ไฟล์นี้ไว้ทดสอบก่อนอัปโหลดเท่านั้น)
$port = 8766
$dir = Split-Path -Parent $PSScriptRoot
$types = @{ '.html' = 'text/html; charset=utf-8'; '.js' = 'text/javascript; charset=utf-8'; '.css' = 'text/css; charset=utf-8';
  '.json' = 'application/json'; '.webmanifest' = 'application/manifest+json'; '.png' = 'image/png'; '.svg' = 'image/svg+xml' }
$l = New-Object Net.HttpListener
$l.Prefixes.Add("http://localhost:$port/")
$l.Start()
Write-Output "Serving $dir at http://localhost:$port/"
while ($l.IsListening) {
  $ctx = $l.GetContext()
  $name = [Uri]::UnescapeDataString($ctx.Request.Url.AbsolutePath.TrimStart('/'))
  if (-not $name -or $name.EndsWith('/')) { $name = $name + 'index.html' }
  $path = [IO.Path]::GetFullPath((Join-Path $dir $name))
  if ((Test-Path $path -PathType Leaf) -and $path.StartsWith($dir)) {
    $bytes = [IO.File]::ReadAllBytes($path)
    $ext = [IO.Path]::GetExtension($path).ToLower()
    $ctx.Response.ContentType = if ($types.ContainsKey($ext)) { $types[$ext] } else { 'application/octet-stream' }
    $ctx.Response.Headers.Add('Cache-Control', 'no-store')
    $ctx.Response.OutputStream.Write($bytes, 0, $bytes.Length)
  } else { $ctx.Response.StatusCode = 404 }
  $ctx.Response.Close()
}
