param([string]$Evidence = 'artifacts/dashboard-excel-details-20261014')
$ErrorActionPreference = 'Stop'
$evidencePath = (Resolve-Path -LiteralPath $Evidence).Path
$renderPath = Join-Path $evidencePath 'excel-rendered'
[void](New-Item -ItemType Directory -Force -Path $renderPath)
$copyPath = Join-Path $evidencePath 'excel-validation-copies'
[void](New-Item -ItemType Directory -Force -Path $copyPath)
$excel = New-Object -ComObject Excel.Application
$excel.Visible = $false
$excel.DisplayAlerts = $true
$excel.AutomationSecurity = 3
$missing = [Type]::Missing
$results = @()
try {
    foreach ($file in (Get-ChildItem -LiteralPath (Join-Path $evidencePath 'samples') -Filter '*.xlsx')) {
        Write-Output "Opening normally: $($file.Name)"
        # The documented OM default is xlNormalLoad (0), without recovery.
        $validationFile = Join-Path $copyPath $file.Name
        Copy-Item -LiteralPath $file.FullName -Destination $validationFile -Force
        $validationHash = (Get-FileHash -LiteralPath $validationFile -Algorithm SHA256).Hash
        $book = $excel.Workbooks.Open($validationFile, 0, $false)
        Write-Output "Opened normally: $($file.Name)"
        try {
            $excel.CalculateFull()
            $dashboard = $book.Worksheets.Item(1)
            $summary = $book.Worksheets.Item(2)
            $data = $book.Worksheets.Item(3)
            $chart = $dashboard.ChartObjects(1).Chart
            $hashDisplays = @()
            $formulaErrors = @()
            # Bulk values avoid a COM round trip per cell. Display checks target
            # standard identifiers/dates/times at first, middle and final rows.
            foreach ($sheet in $book.Worksheets) {
                foreach ($value in $sheet.UsedRange.Value2) {
                    if ($value -is [int] -and $value -lt -2146800000) { $formulaErrors += "$($sheet.Name):$value" }
                }
            }
            $lastRow = [int]$data.ListObjects.Item(1).Range.Rows.Count + 4
            foreach ($rowNumber in @(6, [Math]::Max(6, [int]($lastRow / 2)), [Math]::Max(6, $lastRow))) {
                foreach ($column in @('A','B','C')) {
                    $cell = $data.Range("$column$rowNumber")
                    if ($cell.Text -match '^#{3,}$') { $hashDisplays += "$($data.Name)!$column$rowNumber" }
                }
            }
            $oldValue = $summary.Range('B6').Value2
            $editTracksChart = $null
            $editCheckLimitation = $null
            if ($null -ne $oldValue -and [double]$dashboard.Range('A10').Value2 -gt 0) {
                try {
                    $summary.Range('B6').Value2 = [double]$oldValue + 1
                    $excel.CalculateFull()
                    $newSeriesValues = @($chart.SeriesCollection(1).Values)
                    $editTracksChart = $newSeriesValues[0] -eq ([double]$oldValue + 1)
                    $summary.Range('B6').Value2 = $oldValue
                    $excel.CalculateFull()
                } catch { $editCheckLimitation = $_.Exception.Message }
            }
            $result = [ordered]@{
                file = $file.Name; excelVersion = $excel.Version; normalOpen = $true; corruptLoad = 0; displayAlerts = $true
                validationCopySha256 = $validationHash
                sourceSha256 = (Get-FileHash -LiteralPath $file.FullName -Algorithm SHA256).Hash
                activeSheet = $book.ActiveSheet.Name; sheets = $book.Worksheets.Count; fileFormat = $book.FileFormat
                chartType = $chart.ChartType; seriesFormula = $chart.SeriesCollection(1).Formula
                chartValues = @($chart.SeriesCollection(1).Values); chartTracksEditedCell = $editTracksChart
                editCheckLimitation = $editCheckLimitation; readOnly = $book.ReadOnly; sheetProtected = $summary.ProtectContents
                unique = $dashboard.Range('A10').Value2; open = $dashboard.Range('D10').Value2
                closed = $dashboard.Range('G10').Value2; memberships = $dashboard.Range('J10').Value2
                detailRows = $data.ListObjects.Item(1).ListRows.Count
                hashDisplays = $hashDisplays; formulaErrors = $formulaErrors
                firstId = $data.Range('A6').Text; firstDate = $data.Range('B6').Text; firstTime = $data.Range('C6').Text
                firstSubjectHasFormula = $data.Range('G6').HasFormula
                headers = @($data.ListObjects.Item(1).HeaderRowRange.Value2)
                detailSheet = $data.Name
            }
            if ($chart.ChartType -in @(51,57)) {
                $result.majorUnit = $chart.Axes(2).MajorUnit
                $result.axisMinimum = $chart.Axes(2).MinimumScale
                $result.axisMaximum = $chart.Axes(2).MaximumScale
                if ($result.majorUnit -lt 1 -or $result.majorUnit % 1 -ne 0) { throw 'Non-integer count axis' }
            }
            if ($book.Worksheets.Count -ne 5 -or $data.Name -ne 'פרטי פניות') { throw 'Missing enhanced sheets' }
            if ($file.BaseName -in @('distribution', 'period', 'pie')) {
                # Native chart rendering is a read-only verification artifact;
                # the downloaded XLSX continues to contain editable chart XML.
                try {
                    $chartPngPath = Join-Path $renderPath "$($file.BaseName)-native-chart.png"
                    $exportReturned = $chart.Export($chartPngPath, 'PNG')
                    $result.chartPngRendered = $exportReturned -and (Test-Path -LiteralPath $chartPngPath) -and (Get-Item -LiteralPath $chartPngPath).Length -gt 0
                    if (-not $result.chartPngRendered) {
                        $result.chartPngLimitation = 'Excel returned no PNG pixels; native chart rendering was not verified.'
                        if ((Test-Path -LiteralPath $chartPngPath) -and (Get-Item -LiteralPath $chartPngPath).Length -eq 0) { Remove-Item -LiteralPath $chartPngPath }
                    }
                } catch { $result.chartPngLimitation = $_.Exception.Message }
                # Excel itself renders these sheets. The PDF is validation evidence,
                # not a conversion path used by the application's XLSX exporter.
                try {
                    $dashboard.ExportAsFixedFormat(0, (Join-Path $renderPath "$($file.BaseName)-dashboard.pdf"))
                    $summary.ExportAsFixedFormat(0, (Join-Path $renderPath "$($file.BaseName)-summary.pdf"))
                    # Capture a representative page; no workbook is saved.
                    $data.PageSetup.PrintArea = 'A1:N12'
                    $data.ExportAsFixedFormat(0, (Join-Path $renderPath "$($file.BaseName)-data.pdf"))
                    $result.rendered = $true
                } catch { $result.renderLimitation = $_.Exception.Message }
            }
            $results += [pscustomobject]$result
            $results | ConvertTo-Json -Depth 8 | Set-Content -LiteralPath (Join-Path $evidencePath 'excel-verification.json') -Encoding utf8
            if ($hashDisplays.Count -or $formulaErrors.Count -or $editTracksChart -eq $false) { throw "Excel validation failed for $($file.Name)" }
        } finally { $book.Close($false) }
    }
} finally {
    $excel.Quit()
    [void][Runtime.InteropServices.Marshal]::FinalReleaseComObject($excel)
}
$results | Select-Object file,chartType,unique,memberships,chartTracksEditedCell | Format-Table
