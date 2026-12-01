# สร้างไอคอน PNG (Android/iPhone ต้องใช้ PNG) — วาดแบบเดียวกับ icons/icon.svg
Add-Type -AssemblyName System.Drawing
$root = Split-Path -Parent $PSScriptRoot
function New-RoundRect([float]$x, [float]$y, [float]$w, [float]$h, [float]$r) {
  $p = New-Object System.Drawing.Drawing2D.GraphicsPath
  $d = $r * 2
  $p.AddArc($x, $y, $d, $d, 180, 90); $p.AddArc($x + $w - $d, $y, $d, $d, 270, 90)
  $p.AddArc($x + $w - $d, $y + $h - $d, $d, $d, 0, 90); $p.AddArc($x, $y + $h - $d, $d, $d, 90, 90)
  $p.CloseFigure(); return $p
}
function Save-Icon([int]$size, [string]$name, [bool]$rounded) {
  $s = $size / 512.0
  $bmp = New-Object System.Drawing.Bitmap $size, $size
  $g = [System.Drawing.Graphics]::FromImage($bmp)
  $g.SmoothingMode = 'AntiAlias'; $g.TextRenderingHint = 'AntiAlias'
  $lime = [System.Drawing.ColorTranslator]::FromHtml('#C6F432')
  $ink = [System.Drawing.ColorTranslator]::FromHtml('#151515')
  $pink = [System.Drawing.ColorTranslator]::FromHtml('#FF6FB5')
  if ($rounded) { $g.FillPath((New-Object System.Drawing.SolidBrush $lime), (New-RoundRect 0 0 $size $size (112 * $s))) }
  else { $g.Clear($lime) }
  $pen = New-Object System.Drawing.Pen $ink, (22 * $s)
  $jar = New-RoundRect (136 * $s) (150 * $s) (240 * $s) (250 * $s) (56 * $s)
  $g.FillPath([System.Drawing.Brushes]::White, $jar); $g.DrawPath($pen, $jar)
  $lid = New-RoundRect (160 * $s) (104 * $s) (192 * $s) (62 * $s) (20 * $s)
  $g.FillPath((New-Object System.Drawing.SolidBrush $pink), $lid); $g.DrawPath($pen, $lid)
  $font = New-Object System.Drawing.Font 'Tahoma', (118 * $s), ([System.Drawing.FontStyle]::Bold), ([System.Drawing.GraphicsUnit]::Pixel)
  $fmt = New-Object System.Drawing.StringFormat; $fmt.Alignment = 'Center'; $fmt.LineAlignment = 'Center'
  $g.DrawString([string][char]0x0E3F, $font, (New-Object System.Drawing.SolidBrush $ink), (New-Object System.Drawing.RectangleF (136 * $s), (170 * $s), (240 * $s), (230 * $s)), $fmt)
  $bmp.Save((Join-Path $root "icons\$name"), [System.Drawing.Imaging.ImageFormat]::Png)
  $g.Dispose(); $bmp.Dispose()
}
Save-Icon 192 'icon-192.png' $false
Save-Icon 512 'icon-512.png' $false
Save-Icon 180 'apple-touch-icon.png' $false
Write-Output 'icons done'
