#Requires -Version 7

<#
.SYNOPSIS
    PDB に、md-peruse 自身の関数の名前と行番号が入っているかを検査する。

.DESCRIPTION
    Partner Center のクラッシュ分析は、提出物に同梱した PDB を使って、アドレスを関数名へ直す。
    PDB は、中身が足りなくても生成され、Partner Center にも受理される。そのため、提出の前に検査しないと、
    足りないことに、実際のクラッシュが起きるまで気づけない（Issue #272）。

    Windows 標準の dbghelp.dll で、実行ファイルに対応する PDB を読み、次のどれかなら失敗する。
      - PDB が、実行ファイルと対になっていない（別のビルドのもの）
      - md-peruse 自身の関数が、1 つも入っていない
      - 行番号の付かない関数がある

.PARAMETER ExePath
    検査する実行ファイル。

.PARAMETER PdbPath
    実行ファイルと対になる PDB。ファイル名は問わない。

.EXAMPLE
    ./scripts/check-symbols.ps1 -ExePath src-tauri/target/release/md-peruse.exe -PdbPath src-tauri/target/release/md_peruse.pdb
#>

[CmdletBinding()]
param(
    [Parameter(Mandatory)]
    [string]$ExePath,

    [Parameter(Mandatory)]
    [string]$PdbPath
)

$ErrorActionPreference = 'Stop'
# アプリの本体は lib クレートにある（src-tauri/Cargo.toml の [lib]）。
$ownPrefix = 'md_peruse_lib::'

foreach ($path in @($ExePath, $PdbPath)) {
    if (-not (Test-Path $path -PathType Leaf)) { throw "ファイルが見つかりません: $path" }
}
$exe = (Resolve-Path $ExePath).ProviderPath
$pdb = (Resolve-Path $PdbPath).ProviderPath

Add-Type -TypeDefinition @'
using System;
using System.Collections.Generic;
using System.ComponentModel;
using System.Runtime.InteropServices;

public sealed class PdbSummary
{
    public string LoadedPdb = "";
    public List<string> OwnFunctions = new List<string>();
    public List<string> WithoutLine = new List<string>();
}

public static class PdbReader
{
    const uint SYMOPT_UNDNAME = 0x2;
    const uint SYMOPT_LOAD_LINES = 0x10;
    const uint SYMOPT_FAIL_CRITICAL_ERRORS = 0x200;
    // 実行ファイルと対にならない PDB を、読み込まない。
    const uint SYMOPT_EXACT_SYMBOLS = 0x400;
    const uint SymTagFunction = 5;
    const ulong BaseAddress = 0x140000000;

    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    struct ModuleInfo
    {
        public uint SizeOfStruct;
        public ulong BaseOfImage;
        public uint ImageSize, TimeDateStamp, CheckSum, NumSyms;
        public int SymType;
        [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 32)] public string ModuleName;
        [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 256)] public string ImageName;
        [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 256)] public string LoadedImageName;
        [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 256)] public string LoadedPdbName;
        public uint CVSig;
        [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 780)] public string CVData;
        public uint PdbSig;
        public Guid PdbSig70;
        public uint PdbAge;
        public int PdbUnmatched, DbgUnmatched, LineNumbers, GlobalSymbols, TypeInfo, SourceIndexed, Publics;
        public uint MachineType, Reserved;
    }

    // 末尾の Name は可変長で、SymbolInfo.Name の位置から NameLen 文字が続く。
    [StructLayout(LayoutKind.Sequential)]
    struct SymbolInfo
    {
        public uint SizeOfStruct, TypeIndex;
        public ulong Reserved0, Reserved1;
        public uint Index, Size;
        public ulong ModBase;
        public uint Flags;
        public ulong Value, Address;
        public uint Register, Scope, Tag, NameLen, MaxNameLen;
        public ushort Name;
    }

    [StructLayout(LayoutKind.Sequential)]
    struct LineInfo
    {
        public uint SizeOfStruct;
        public IntPtr Key;
        public uint LineNumber;
        public IntPtr FileName;
        public ulong Address;
    }

    delegate bool EnumCallback(IntPtr symbol, uint size, IntPtr context);

    [DllImport("dbghelp.dll")]
    static extern uint SymSetOptions(uint options);
    [DllImport("dbghelp.dll", SetLastError = true, CharSet = CharSet.Unicode)]
    static extern bool SymInitializeW(IntPtr process, string searchPath, bool invade);
    [DllImport("dbghelp.dll")]
    static extern bool SymCleanup(IntPtr process);
    [DllImport("dbghelp.dll", SetLastError = true, CharSet = CharSet.Unicode)]
    static extern ulong SymLoadModuleExW(IntPtr process, IntPtr file, string image, string module, ulong address, uint size, IntPtr data, uint flags);
    [DllImport("dbghelp.dll", SetLastError = true, CharSet = CharSet.Unicode)]
    static extern bool SymGetModuleInfoW64(IntPtr process, ulong address, ref ModuleInfo info);
    [DllImport("dbghelp.dll", SetLastError = true, CharSet = CharSet.Unicode)]
    static extern bool SymEnumSymbolsW(IntPtr process, ulong address, string mask, EnumCallback callback, IntPtr context);
    [DllImport("dbghelp.dll", SetLastError = true, CharSet = CharSet.Unicode)]
    static extern bool SymGetLineFromAddrW64(IntPtr process, ulong address, out uint displacement, ref LineInfo line);

    public static PdbSummary Read(string exe, string pdbDirectory, string ownPrefix)
    {
        // 実在のプロセスは要らない。dbghelp は、この値を、読み込んだシンボルの識別にだけ使う。
        IntPtr session = new IntPtr(1);
        SymSetOptions(SYMOPT_UNDNAME | SYMOPT_LOAD_LINES | SYMOPT_FAIL_CRITICAL_ERRORS | SYMOPT_EXACT_SYMBOLS);
        if (!SymInitializeW(session, pdbDirectory, false)) throw new Win32Exception();
        try
        {
            ulong module = SymLoadModuleExW(session, IntPtr.Zero, exe, null, BaseAddress, 0, IntPtr.Zero, 0);
            if (module == 0) throw new Win32Exception();

            var info = new ModuleInfo();
            info.SizeOfStruct = (uint)Marshal.SizeOf<ModuleInfo>();
            if (!SymGetModuleInfoW64(session, module, ref info)) throw new Win32Exception();

            var summary = new PdbSummary { LoadedPdb = info.LoadedPdbName };
            int nameOffset = (int)Marshal.OffsetOf<SymbolInfo>("Name");
            EnumCallback callback = (pointer, size, context) =>
            {
                var symbol = Marshal.PtrToStructure<SymbolInfo>(pointer);
                if (symbol.Tag != SymTagFunction) return true;
                string name = Marshal.PtrToStringUni(IntPtr.Add(pointer, nameOffset), (int)symbol.NameLen).TrimEnd('\0');
                if (!name.StartsWith(ownPrefix, StringComparison.Ordinal)) return true;
                summary.OwnFunctions.Add(name);
                var line = new LineInfo();
                line.SizeOfStruct = (uint)Marshal.SizeOf<LineInfo>();
                uint displacement;
                if (!SymGetLineFromAddrW64(session, symbol.Address, out displacement, ref line)) summary.WithoutLine.Add(name);
                return true;
            };
            if (!SymEnumSymbolsW(session, module, "*", callback, IntPtr.Zero)) throw new Win32Exception();
            return summary;
        }
        finally { SymCleanup(session); }
    }
}
'@

# 実行ファイルが記録している PDB のファイル名（ビルドした場所の絶対パスから、名前だけを取り出す）。
function Get-RecordedPdbName([string]$Path) {
    $stream = [System.IO.File]::OpenRead($Path)
    try {
        $reader = [System.Reflection.PortableExecutable.PEReader]::new($stream)
        $entry = $reader.ReadDebugDirectory() | Where-Object Type -EQ 'CodeView' | Select-Object -First 1
        if (-not $entry) { throw "実行ファイルに、PDB の情報がありません: $Path" }
        return Split-Path $reader.ReadCodeViewDebugDirectoryData($entry).Path -Leaf
    }
    finally { $stream.Dispose() }
}

Write-Host "==> シンボルの検査: $(Split-Path $pdb -Leaf)"
# dbghelp は、実行ファイルが記録した名前で PDB を探す。名前を変えた PDB も検査できるよう、その名前で写す。
$staging = Join-Path ([System.IO.Path]::GetTempPath()) "md-peruse-check-symbols-$([guid]::NewGuid())"
$stagedPdb = Join-Path $staging (Get-RecordedPdbName $exe)
try {
    New-Item -ItemType Directory -Path $staging -Force | Out-Null
    Copy-Item -LiteralPath $pdb -Destination $stagedPdb
    $summary = [PdbReader]::Read($exe, $staging, $ownPrefix)
}
finally {
    if (Test-Path $staging) { Remove-Item $staging -Recurse -Force }
}

# dbghelp は、ビルドした場所に残っている PDB も探す。そちらを読むと、渡した PDB を検査したことにならない。
if ($summary.LoadedPdb -ne $stagedPdb) {
    throw "指定した PDB を、実行ファイルと対のものとして読めませんでした。指定: $pdb、読み込み: $($summary.LoadedPdb ? $summary.LoadedPdb : 'なし')"
}
if ($summary.OwnFunctions.Count -eq 0) {
    throw "PDB に、$ownPrefix の関数が 1 つもありません。src-tauri/Cargo.toml の [profile.release] の debug を確認してください。"
}
if ($summary.WithoutLine.Count -gt 0) {
    $examples = ($summary.WithoutLine | Select-Object -First 5) -join ', '
    throw "行番号の付かない関数が $($summary.WithoutLine.Count) 件あります（全 $($summary.OwnFunctions.Count) 件）: $examples"
}
Write-Host "  $ownPrefix の関数: $($summary.OwnFunctions.Count) 件（すべて行番号あり）"
