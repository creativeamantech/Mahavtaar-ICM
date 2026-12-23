<?php
declare(strict_types=1);

namespace Mahavtaar\Services;

use ZipArchive;

/**
 * Zero-dependency pure PHP 8.2 Office Open XML (.xlsx) multi-sheet builder
 * compatible with Hostinger shared hosting (uses built-in ZipArchive).
 */
final class SimpleXlsxBuilder
{
    private static function xmlEscape(string $value): string
    {
        return htmlspecialchars($value, ENT_XML1 | ENT_COMPAT, 'UTF-8');
    }

    private static function colLetter(int $indexZeroBased): string
    {
        $col = '';
        $n = $indexZeroBased;
        while ($n >= 0) {
            $col = chr(65 + ($n % 26)) . $col;
            $n = intdiv($n, 26) - 1;
        }
        return $col;
    }

    private static function sanitizeSheetName(string $name): string
    {
        $clean = preg_replace('/[\\\\\\/?*\\[\\]:]/', ' ', $name) ?? 'Sheet';
        $clean = trim($clean);
        if ($clean === '') $clean = 'Sheet';
        return mb_substr($clean, 0, 31, 'UTF-8');
    }

    /**
     * @param array<int, array{name: string, headers: array<int, string>, rows: array<int, array<int, scalar|null>>}> $sheets
     */
    public static function buildBinary(array $sheets): string
    {
        $tmpFile = tempnam(sys_get_temp_dir(), 'mahavtaar_xlsx_');
        if ($tmpFile === false) {
            throw new \RuntimeException('Unable to allocate temporary file for XLSX export.');
        }

        $zip = new ZipArchive();
        if ($zip->open($tmpFile, ZipArchive::OVERWRITE | ZipArchive::CREATE) !== true) {
            @unlink($tmpFile);
            throw new \RuntimeException('Unable to initialize ZIP archive for XLSX export.');
        }

        $sheetFilesXml = '';
        $workbookSheetsXml = '';
        $workbookRelsXml = '';

        foreach ($sheets as $idx => $sheet) {
            $num = $idx + 1;
            $sheetName = self::sanitizeSheetName($sheet['name']);
            $sheetFilesXml .= '<Override PartName="/xl/worksheets/sheet' . $num . '.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>';
            $workbookSheetsXml .= '<sheet name="' . self::xmlEscape($sheetName) . '" sheetId="' . $num . '" r:id="rId' . $num . '"/>';
            $workbookRelsXml .= '<Relationship Id="rId' . $num . '" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet' . $num . '.xml"/>';

            $allRows = [];
            if (!empty($sheet['headers'])) {
                $allRows[] = $sheet['headers'];
            }
            foreach ($sheet['rows'] as $row) {
                $allRows[] = $row;
            }

            $rowsXml = '';
            foreach ($allRows as $rIdx => $cells) {
                $rowNum = $rIdx + 1;
                $cellsXml = '';
                foreach (array_values($cells) as $cIdx => $val) {
                    $ref = self::colLetter($cIdx) . $rowNum;
                    if ($val === null || $val === '') {
                        continue;
                    }
                    if ($rIdx > 0 && (is_int($val) || is_float($val) || (is_string($val) && preg_match('/^-?\d+(\.\d+)?$/', $val) === 1 && !(strlen($val) > 1 && $val[0] === '0' && $val[1] !== '.') && strlen($val) <= 12))) {
                        $cellsXml .= '<c r="' . $ref . '" t="n"><v>' . (string)$val . '</v></c>';
                    } else {
                        $cellsXml .= '<c r="' . $ref . '" t="inlineStr"><is><t xml:space="preserve">' . self::xmlEscape((string)$val) . '</t></is></c>';
                    }
                }
                $rowsXml .= '<row r="' . $rowNum . '">' . $cellsXml . '</row>';
            }

            $sheetXml = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
                . '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">'
                . '<sheetData>' . $rowsXml . '</sheetData>'
                . '</worksheet>';
            $zip->addFromString('xl/worksheets/sheet' . $num . '.xml', $sheetXml);
        }

        $contentTypes = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
            . '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
            . '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
            . '<Default Extension="xml" ContentType="application/xml"/>'
            . '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>'
            . $sheetFilesXml
            . '</Types>';

        $rootRels = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
            . '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
            . '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>'
            . '</Relationships>';

        $workbookXml = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
            . '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" '
            . 'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">'
            . '<sheets>' . $workbookSheetsXml . '</sheets>'
            . '</workbook>';

        $workbookRels = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
            . '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
            . $workbookRelsXml
            . '</Relationships>';

        $zip->addFromString('[Content_Types].xml', $contentTypes);
        $zip->addFromString('_rels/.rels', $rootRels);
        $zip->addFromString('xl/workbook.xml', $workbookXml);
        $zip->addFromString('xl/_rels/workbook.xml.rels', $workbookRels);
        $zip->close();

        $binary = file_get_contents($tmpFile);
        @unlink($tmpFile);
        if ($binary === false) {
            throw new \RuntimeException('Failed to read generated XLSX binary.');
        }
        return $binary;
    }
}
