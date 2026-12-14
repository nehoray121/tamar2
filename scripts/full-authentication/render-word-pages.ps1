param([string]$Root='C:\Users\nehor\Desktop\tamar')
$ErrorActionPreference='Stop'
Add-Type -AssemblyName System.Drawing
$delivery=Join-Path $Root 'artifacts/full-authentication-20261124/delivery'
$render=Join-Path $Root 'artifacts/full-authentication-20261124/word-native-pages'
[IO.Directory]::CreateDirectory($render) | Out-Null
$word=$null; $document=$null
try {
    $word=New-Object -ComObject Word.Application
    $word.Visible=$false; $word.DisplayAlerts=0
    $document=$word.Documents.Open((Join-Path $delivery 'Repair-Tamar-Full-Login-OVERWRITE.docx'),$false,$true)
    $document.ActiveWindow.View.Type=3
    $document.Repaginate()
    $pages=$document.ComputeStatistics(2)
    Write-Output "Word page count: $pages"
    $results=@()
    for($page=1;$page -le $pages;$page++) {
        $start=$document.GoTo(1,1,$page).Start
        if($page -lt $pages) { $end=$document.GoTo(1,1,($page+1)).Start }
        else { $end=$document.Content.End }
        $range=$document.Range($start,$end)
        [IO.File]::WriteAllText((Join-Path $render ("page-{0:000}.txt" -f $page)),[string]$range.Text,[Text.Encoding]::UTF8)
        [byte[]]$bits=$range.EnhMetaFileBits
        $stream=New-Object IO.MemoryStream(,$bits)
        $metafile=New-Object Drawing.Imaging.Metafile($stream)
        $width=1200
        $height=[Math]::Max(1,[int]([double]$metafile.Height*$width/$metafile.Width))
        $bitmap=New-Object Drawing.Bitmap($width,$height)
        $graphics=[Drawing.Graphics]::FromImage($bitmap)
        try {
            $graphics.PageUnit=[Drawing.GraphicsUnit]::Pixel
            $graphics.PageScale=1
            $graphics.Clear([Drawing.Color]::White)
            $graphics.DrawImage($metafile,0,0,$width,$height)
            $file=Join-Path $render ("page-{0:000}.png" -f $page)
            $bitmap.Save($file,[Drawing.Imaging.ImageFormat]::Png)
            $results+=@{ page=$page; width=$width; height=$height; bytes=$bits.Length; start=$start; end=$end }
        } finally { $graphics.Dispose(); $bitmap.Dispose(); $metafile.Dispose(); $stream.Dispose() }
    }
    @{ renderer='Microsoft Word Range.EnhMetaFileBits'; pages=$pages; images=$results } | ConvertTo-Json -Depth 5 | Set-Content -LiteralPath (Join-Path $render 'render.json') -Encoding UTF8
} finally {
    if($document){$document.Close(0);[void][Runtime.InteropServices.Marshal]::ReleaseComObject($document)}
    if($word){$word.Quit();[void][Runtime.InteropServices.Marshal]::ReleaseComObject($word)}
}
