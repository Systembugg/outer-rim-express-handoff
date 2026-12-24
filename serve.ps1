# Offline launcher for Windows. Uses only what ships with Windows; nothing to install.
param([int]$Port = 5173, [switch]$NoBrowser)
$root = [IO.Path]::GetFullPath($PSScriptRoot)
$types = @{ '.html'='text/html; charset=utf-8'; '.js'='text/javascript; charset=utf-8'; '.mjs'='text/javascript; charset=utf-8'; '.css'='text/css; charset=utf-8'; '.json'='application/json'; '.glb'='model/gltf-binary'; '.webp'='image/webp'; '.png'='image/png'; '.jpg'='image/jpeg'; '.mp3'='audio/mpeg'; '.woff2'='font/woff2'; '.wasm'='application/wasm' }
$server = $null
foreach ($p in $Port..($Port + 20)) {
  $try = New-Object System.Net.HttpListener
  $try.Prefixes.Add("http://localhost:$p/")
  try { $try.Start(); $server = $try; $Port = $p; break } catch { }
}
if (-not $server) { Write-Host 'Could not open a local port.'; exit 1 }
$url = "http://localhost:$Port/"
Write-Host ''
Write-Host "  Meridian Express is running at $url"
Write-Host '  Keep this window open while you play. Close it to stop.'
Write-Host ''
if (-not $NoBrowser) { Start-Process $url }
while ($server.IsListening) {
  $ctx = $server.GetContext(); $res = $ctx.Response
  try {
    $rel = [Uri]::UnescapeDataString($ctx.Request.Url.AbsolutePath).TrimStart('/')
    if ($rel -eq '') { $rel = 'index.html' }
    $file = [IO.Path]::GetFullPath([IO.Path]::Combine($root, $rel))
    if (-not $file.StartsWith($root + [IO.Path]::DirectorySeparatorChar) -or -not [IO.File]::Exists($file)) { $res.StatusCode = 404 }
    else {
      $data = [IO.File]::ReadAllBytes($file); $from = 0; $to = $data.Length - 1
      $type = $types[[IO.Path]::GetExtension($file).ToLower()]; if (-not $type) { $type = 'application/octet-stream' }
      $res.ContentType = $type; $res.AddHeader('Accept-Ranges', 'bytes'); $res.AddHeader('Cache-Control', 'no-cache')
      if ($ctx.Request.Headers['Range'] -match '^bytes=(\d+)-(\d*)$') {
        $from = [int]$Matches[1]; if ($Matches[2]) { $to = [Math]::Min([int]$Matches[2], $to) }
        if ($from -gt $to) { $from = 0; $to = $data.Length - 1 } else { $res.StatusCode = 206; $res.AddHeader('Content-Range', "bytes $from-$to/$($data.Length)") }
      }
      $res.ContentLength64 = $to - $from + 1
      if ($ctx.Request.HttpMethod -ne 'HEAD') { $res.OutputStream.Write($data, $from, $to - $from + 1) }
    }
  } catch { } finally { try { $res.Close() } catch { } }
}
