// Keeps the DWM frame and shadow while the NSIS page owns the entire client area.
#define WIN32_LEAN_AND_MEAN
#define NOMINMAX
#define UNICODE
#include <windows.h>
#include <tlhelp32.h>
#include <objidl.h>
#include <commctrl.h>
#include <dwmapi.h>
#include <gdiplus.h>
#include <shobjidl.h>
#include <new>
#include <algorithm>
#include <string>
static HRESULT ApplyInstallerDwmFrame(HWND window) {
    // Keep borderless opaque client area with rounded DWM corners; remove WS_CAPTION/glass blur
    // and WS_EX_LAYERED so Windows 11 never draws a duplicate minimize button or Explorer bleed-through.
    LONG style = GetWindowLongW(window, GWL_STYLE);
    style &= ~(WS_CAPTION | WS_THICKFRAME | WS_SYSMENU | WS_MINIMIZEBOX | WS_MAXIMIZEBOX);
    SetWindowLongW(window, GWL_STYLE, style);
    LONG exStyle = GetWindowLongW(window, GWL_EXSTYLE);
    if (exStyle & WS_EX_LAYERED) {
        SetWindowLongW(window, GWL_EXSTYLE, exStyle & ~WS_EX_LAYERED);
    }
    const DWMNCRENDERINGPOLICY policy = DWMNCRP_ENABLED;
    HRESULT result = DwmSetWindowAttribute(window, DWMWA_NCRENDERING_POLICY, &policy, sizeof(policy));
    if (FAILED(result)) return result;
    const DWORD rounded = 2; // DWMWCP_ROUND
    DwmSetWindowAttribute(window, 33, &rounded, sizeof(rounded));
    const DWORD noBackdrop = 1; // DWMSBT_NONE (disables Mica/Acrylic transparency bleed-through)
    DwmSetWindowAttribute(window, 38, &noBackdrop, sizeof(noBackdrop));
    const COLORREF borderColor = RGB(38, 38, 43); // subtle #26262B Stitch hairline
    DwmSetWindowAttribute(window, 34, &borderColor, sizeof(borderColor));
    SetWindowPos(window, nullptr, 0, 0, 0, 0,
                 SWP_NOMOVE | SWP_NOSIZE | SWP_NOZORDER | SWP_NOACTIVATE | SWP_FRAMECHANGED);
    return S_OK;
}

#include "restart-banner.h"
#include "restart-status.h"
#include "progress.h"
#include "extract.h"
#include "extract-report.h"
#include "directory-report.h"
#include "uninstall-data.h"
#include "uninstall-report.h"

using namespace Gdiplus;

// Returns whether the UTF-8 report was saved; failure still presents the original error unless silent.
extern "C" __declspec(dllexport) int __cdecl InstallerReportDirectoryFailure(
    HWND parent, DWORD error, LPCWSTR source, LPCWSTR destination, DWORD restoreError, LPCWSTR backup,
    LPCWSTR log, LPCWSTR reportPath, int show, LPCWSTR title, LPCWSTR heading, LPCWSTR hint, LPCWSTR copy,
    LPCWSTR expand, LPCWSTR collapse, LPCWSTR savedFormat, LPCWSTR unsaved, LPCWSTR copied) {
    try {
        const std::wstring report = directory_report::Compose(error, source, destination, restoreError, backup, extract_report::ReadOutput(log));
        const bool saved = extract_report::WriteUtf8(reportPath, report);
        if (show) {
            std::wstring footer = saved ? savedFormat : unsaved;
            const auto placeholder = footer.find(L"%s");
            if (saved && placeholder != std::wstring::npos) footer.replace(placeholder, 2, reportPath);
            const extract_report::DialogStrings strings{title, heading, copy, expand, collapse, footer.c_str(), copied};
            const std::wstring content = directory_report::Content(error, hint, restoreError, backup);
            extract_report::Show(parent, content, extract_report::BoundedExcerpt(extract_report::Lines(extract_report::Trim(report))), report, strings);
        }
        return saved ? 1 : 0;
    } catch (const std::bad_alloc&) {
        if (show) MessageBoxW(parent, hint, heading, MB_OK | MB_ICONEXCLAMATION);
        return 0;
    }
}

// Saves the extraction failure report and, unless silent, presents its headline with a copy action.
// Returns 1 when the report file was written and 0 otherwise; the dialog outcome never fails the caller.
extern "C" __declspec(dllexport) int __cdecl InstallerReportExtractFailure(
    HWND parent, int code, LPCWSTR archive, LPCWSTR destination, LPCWSTR log, LPCWSTR reportPath, int show,
    LPCWSTR title, LPCWSTR heading, LPCWSTR hint, LPCWSTR copy, LPCWSTR expand, LPCWSTR collapse, LPCWSTR savedFormat, LPCWSTR unsaved, LPCWSTR copied) {
    try {
        const std::wstring output = extract_report::ReadOutput(log);
        const std::wstring report = extract_report::Compose(code, archive, destination, output,
            extract_report::Timestamp(), extract_report::WindowsVersion());
        const bool saved = extract_report::WriteUtf8(reportPath, report);
        if (show) {
            std::wstring footer = saved ? savedFormat : unsaved;
            const auto placeholder = footer.find(L"%s");
            if (saved && placeholder != std::wstring::npos) footer.replace(placeholder, 2, reportPath);
            const extract_report::DialogStrings strings{title, heading, copy, expand, collapse, footer.c_str(), copied};
            const std::wstring content = extract_report::Headline(code, output, archive) + L"\r\n\r\n" + hint;
            extract_report::Show(parent, content, extract_report::Excerpt(report), report, strings);
        }
        return saved ? 1 : 0;
    } catch (const std::bad_alloc&) {
        return 0;
    }
}

// Returns a Win32 error code; no cleanup request may traverse a linked root or touch the protected root.
extern "C" __declspec(dllexport) DWORD __cdecl UninstallRemoveData(LPCWSTR path, LPCWSTR installation, LPCWSTR protectedRoot) {
    return uninstall_data::Remove(path, installation, protectedRoot);
}

// Returns a Win32 error code; only ordinary empty directories strictly below the stop directory are removed.
extern "C" __declspec(dllexport) DWORD __cdecl UninstallRemoveEmptyParents(LPCWSTR path, LPCWSTR stop) {
    return uninstall_data::RemoveEmptyParents(path, stop);
}

// Match the affected executable, not another user's or directory's same-named application.
// Returns 0 while running, 1 when absent, and -1 if the process list cannot be read.
extern "C" __declspec(dllexport) int __cdecl InstallerFindProcess(LPCWSTR executable) {
    WCHAR target[32768];
    DWORD length = GetLongPathNameW(executable, target, ARRAYSIZE(target));
    LPCWSTR expected = length > 0 && length < ARRAYSIZE(target) ? target : executable;
    LPCWSTR filename = wcsrchr(expected, L'\\');
    filename = filename ? filename + 1 : expected;
    HANDLE snapshot = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0);
    if (snapshot == INVALID_HANDLE_VALUE) return -1;
    PROCESSENTRY32W entry = {};
    entry.dwSize = sizeof(entry);
    int result = 1;
    BOOL present = Process32FirstW(snapshot, &entry);
    while (present) {
        if (_wcsicmp(entry.szExeFile, filename) == 0) {
            HANDLE process = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, FALSE, entry.th32ProcessID);
            if (process) {
                WCHAR path[32768];
                DWORD count = ARRAYSIZE(path);
                if (QueryFullProcessImageNameW(process, 0, path, &count) && _wcsicmp(path, expected) == 0) result = 0;
                CloseHandle(process);
                if (result == 0) break;
            }
        }
        present = Process32NextW(snapshot, &entry);
    }
    if (!present && GetLastError() != ERROR_NO_MORE_FILES) result = -1;
    CloseHandle(snapshot);
    return result;
}

struct ProgressPage {
    InstallProgress progress{GetTickCount64()};
    bool dark;
    UINT dpi;
    ULONG_PTR gdiplus;
    Image* brand;
    Bitmap* backdrop;
    Bitmap* buffer;
    HDC bufferDc;
    HBITMAP bufferBitmap;
    HGDIOBJ previousBitmap;
    UINT pressedCommand;
    UINT hoveredCommand;
    ARGB controlHover;
    ARGB controlPressed;
    WCHAR captions[5][128];
    HWND finish, launch, minimize, close;
    bool controlsVisible = false;
    int finishChoice = -1;
    HFONT finishFont, launchFont;

    ~ProgressPage() {
        if (finishFont) DeleteObject(finishFont);
        if (launchFont) DeleteObject(launchFont);
        delete buffer;
        delete backdrop;
        delete brand;
        if (previousBitmap) SelectObject(bufferDc, previousBitmap);
        if (bufferBitmap) DeleteObject(bufferBitmap);
        if (bufferDc) DeleteDC(bufferDc);
        if (gdiplus) GdiplusShutdown(gdiplus);
    }
};

static void AddForgeGlow(Graphics& graphics, REAL cx, REAL cy, REAL rx, REAL ry, BYTE alpha, BYTE r, BYTE g, BYTE b) {
    GraphicsPath path;
    path.AddEllipse(cx - rx, cy - ry, rx * 2.0f, ry * 2.0f);
    PathGradientBrush brush(&path);
    brush.SetCenterPoint(PointF(cx, cy));
    brush.SetCenterColor(Color(alpha, r, g, b));
    Color surround(0, r, g, b);
    int count = 1;
    brush.SetSurroundColors(&surround, &count);
    graphics.FillPath(&brush, &path);
}

static void PaintForgeBackdrop(Graphics& graphics, bool dark) {
    if (!dark) {
        graphics.Clear(Color(255, 255, 255, 255));
        return;
    }
    graphics.Clear(Color(255, 11, 10, 9));
    // Matches Stitch `installing screen` warm-copper cloud nebula over deep obsidian.
    AddForgeGlow(graphics, 12.0f, 200.0f, 250.0f, 260.0f, 88, 217, 119, 54);
    AddForgeGlow(graphics, 588.0f, 240.0f, 240.0f, 250.0f, 76, 204, 102, 38);
    AddForgeGlow(graphics, 520.0f, 540.0f, 260.0f, 200.0f, 64, 186, 84, 28);
    AddForgeGlow(graphics, 48.0f, 550.0f, 200.0f, 180.0f, 48, 168, 76, 24);
    AddForgeGlow(graphics, 300.0f, 270.0f, 180.0f, 140.0f, 32, 217, 119, 54);
}

// NSIS shows its page after MUI's SHOW callback; keep its controls off screen.
static LRESULT CALLBACK HiddenPageProc(HWND window, UINT message, WPARAM wparam,
                                      LPARAM lparam, UINT_PTR id, DWORD_PTR) {
    if (message == WM_WINDOWPOSCHANGING) {
        auto* position = reinterpret_cast<WINDOWPOS*>(lparam);
        position->flags = (position->flags & ~SWP_SHOWWINDOW) | SWP_HIDEWINDOW;
    }
    if (message == WM_NCDESTROY) RemoveWindowSubclass(window, HiddenPageProc, id);
    return DefSubclassProc(window, message, wparam, lparam);
}

static void FillProgress(Graphics& graphics, Brush& brush, REAL width) {
    if (width <= 0) return;
    const REAL y = 392.0f;
    const REAL h = 6.0f;
    const REAL d = 6.0f;
    if (width < d) { graphics.FillRectangle(&brush, 64.0f, y, width, h); return; }
    GraphicsPath path;
    path.AddArc(64.0f, y, d, d, 180.0f, 90.0f);
    path.AddArc(64.0f + width - d, y, d, d, 270.0f, 90.0f);
    path.AddArc(64.0f + width - d, y + h - d, d, d, 0.0f, 90.0f);
    path.AddArc(64.0f, y + h - d, d, d, 90.0f, 90.0f);
    path.CloseFigure();
    graphics.FillPath(&brush, &path);
}

static UINT CaptionCommand(const ProgressPage& page, LPARAM position) {
    const int x = static_cast<short>(LOWORD(position));
    const int y = static_cast<short>(HIWORD(position));
    if (y < 0 || y >= MulDiv(48, page.dpi, 96) || x < MulDiv(504, page.dpi, 96) || x >= MulDiv(600, page.dpi, 96)) return 0;
    // Installation cannot be cancelled with the progress page close button.
    return x >= MulDiv(548, page.dpi, 96) ? 0 : SC_MINIMIZE;
}

static void PaintCaptionButtons(Graphics& graphics, const ProgressPage& page) {
    if (page.backdrop) {
        graphics.DrawImage(page.backdrop, Rect(504, 0, 96, 48), MulDiv(504, page.dpi, 96), 0, MulDiv(96, page.dpi, 96), MulDiv(48, page.dpi, 96), UnitPixel);
    } else {
        SolidBrush background(page.dark ? Color(255, 11, 10, 9) : Color(255, 255, 255, 255));
        graphics.FillRectangle(&background, 504, 0, 96, 48);
    }
    SolidBrush ink(page.dark ? Color(255, 244, 242, 238) : Color(255, 15, 17, 21));
    // Disabled caption uses the same foreground with reduced opacity in both themes.
    SolidBrush disabledInk(page.dark ? Color(96, 244, 242, 238) : Color(96, 15, 17, 21));
    FontFamily family(L"Segoe UI");
    Font font(&family, 16, FontStyleRegular, UnitPixel);
    StringFormat centered;
    centered.SetAlignment(StringAlignmentCenter);
    centered.SetLineAlignment(StringAlignmentCenter);
    for (UINT command : {SC_MINIMIZE, SC_CLOSE}) {
        const int x = command == SC_MINIMIZE ? 504 : 548;
        if (page.hoveredCommand == command && (!page.pressedCommand || page.pressedCommand == command)) {
            const bool pressed = page.pressedCommand == command;
            SolidBrush fill(Color(pressed ? page.controlPressed : page.controlHover));
            GraphicsPath path;
            path.AddArc(x, 8, 20, 20, 180, 90);
            path.AddArc(x + 20, 8, 20, 20, 270, 90);
            path.AddArc(x + 20, 20, 20, 20, 0, 90);
            path.AddArc(x, 20, 20, 20, 90, 90);
            path.CloseFigure();
            graphics.FillPath(&fill, &path);
        }
        graphics.DrawString(command == SC_MINIMIZE ? L"\x2212" : L"\x00d7", -1,
            &font, RectF(static_cast<REAL>(x), 8, 40, 32), &centered, command == SC_CLOSE ? &disabledInk : &ink);
    }
}

static void InvalidateCaptionButtons(HWND window, const ProgressPage& page) {
    RECT bounds{MulDiv(504, page.dpi, 96), 0, MulDiv(600, page.dpi, 96), MulDiv(48, page.dpi, 96)};
    InvalidateRect(window, &bounds, FALSE);
}

// NSIS ui.h: request that the stock instfiles page run its leave callback.
constexpr UINT WM_NOTIFY_OUTER_NEXT = WM_USER + 8;

static void RequestFinish(HWND window, ProgressPage& page, bool launch) {
    if (!page.controlsVisible || page.finishChoice >= 0) return;
    if (PostMessageW(GetParent(window), WM_NOTIFY_OUTER_NEXT, 1, 0)) page.finishChoice = launch ? 1 : 0;
}

static void RevealFinish(HWND window, ProgressPage& page) {
    page.controlsVisible = true;
    KillTimer(window, 1);
    SetWindowTextW(window, L"");
    InvalidateRect(window, nullptr, FALSE);
    for (HWND child : {page.finish, page.launch, page.minimize, page.close}) ShowWindow(child, SW_SHOWNA);
    HWND frame = GetParent(window);
    if (GetForegroundWindow() != frame || IsIconic(frame)) {
        FLASHWINFO flash = {sizeof(flash), frame, FLASHW_TRAY, 3, 0};
        FlashWindowEx(&flash);
    }
}

static LRESULT DrawFinishControl(const ProgressPage& page, NMCUSTOMDRAW& draw) {
    if (draw.dwDrawStage != CDDS_PREPAINT) return CDRF_DODEFAULT;
    const HWND control = draw.hdr.hwndFrom;
    const bool primary = control == page.finish;
    const bool checkbox = control == page.launch;
    const bool pressed = (draw.uItemState & CDIS_SELECTED) != 0;
    const bool hot = (draw.uItemState & CDIS_HOT) != 0;
    const Color background = page.dark ? Color(255,11,10,9) : Color(255,255,255,255);
    const Color foreground = page.dark ? Color(255,244,242,238) : Color(255,15,17,21);
    const Color accent = page.dark ? Color(255,244,242,238) : Color(255,15,17,21);
    const Color inverse = page.dark ? Color(255,11,10,9) : Color(255,255,255,255);
    RECT rect; GetClientRect(control, &rect);
    HDC dc = draw.hdc;
    const int saved = SaveDC(dc);
    {
        Graphics graphics(dc);
        graphics.ScaleTransform(page.dpi / 96.0f, page.dpi / 96.0f);
        graphics.SetSmoothingMode(SmoothingModeAntiAlias);
        graphics.Clear(background);
        const bool checked = checkbox && SendMessageW(control, BM_GETCHECK, 0, 0) == BST_CHECKED;
        Color fill = primary ? accent : background;
        if (primary && (hot || pressed)) {
            fill = page.dark ? (pressed ? Color(255,212,219,233) : Color(255,233,236,242))
                             : (pressed ? Color(255,0,0,0) : Color(255,45,49,53));
        } else if (checkbox) {
            fill = checked ? accent : background;
        } else if (hot || pressed) {
            fill = Color(pressed ? page.controlPressed : page.controlHover);
        }
        const REAL x = checkbox ? 8.0f : 0.0f, y = checkbox ? 7.0f : 0.0f;
        const REAL w = checkbox ? 18.0f : rect.right * 96.0f / page.dpi;
        const REAL h = checkbox ? 18.0f : rect.bottom * 96.0f / page.dpi;
        const REAL d = checkbox ? 6.0f : 20.0f;
        GraphicsPath path;
        path.AddArc(x,y,d,d,180,90); path.AddArc(x+w-d,y,d,d,270,90);
        path.AddArc(x+w-d,y+h-d,d,d,0,90); path.AddArc(x,y+h-d,d,d,90,90); path.CloseFigure();
        SolidBrush brush(fill); graphics.FillPath(&brush,&path);
        if (checkbox && !checked) {
            Pen border(page.dark ? Color(255,97,102,107) : Color(255,187,192,200)); graphics.DrawPath(&border,&path);
        } else if (checked) {
            Pen pen(inverse,2.0f); Point points[] = {{12,16},{16,20},{22,12}};
            graphics.DrawLines(&pen,points,3);
        }
    }
    WCHAR caption[256]; GetWindowTextW(control,caption,ARRAYSIZE(caption));
    const Color text = primary ? inverse : foreground;
    SetTextColor(dc,RGB(text.GetR(),text.GetG(),text.GetB())); SetBkMode(dc,TRANSPARENT);
    SelectObject(dc,checkbox ? page.launchFont : page.finishFont);
    if (checkbox) rect.left += MulDiv(34,page.dpi,96);
    DrawTextW(dc,caption,-1,&rect,DT_VCENTER | DT_SINGLELINE | DT_NOPREFIX | (checkbox ? DT_LEFT : DT_CENTER));
    if (draw.uItemState & CDIS_FOCUS) { InflateRect(&rect,-3,-3); DrawFocusRect(dc,&rect); }
    RestoreDC(dc,saved);
    return CDRF_SKIPDEFAULT;
}

static LRESULT CALLBACK ProgressProc(HWND window, UINT message, WPARAM wparam, LPARAM lparam) {
    auto* page = reinterpret_cast<ProgressPage*>(GetWindowLongPtrW(window, GWLP_USERDATA));
    if (message == WM_CREATE) {
        page = static_cast<ProgressPage*>(reinterpret_cast<CREATESTRUCTW*>(lparam)->lpCreateParams);
        SetWindowLongPtrW(window, GWLP_USERDATA, reinterpret_cast<LONG_PTR>(page));
    }
    if (message == WM_ERASEBKGND) return 1;
    if (message == WM_TIMER && page && wparam == 1) {
        if (page->controlsVisible) return 0;
        InvalidateRect(window, nullptr, FALSE);
        if (page->progress.succeeded && GetTickCount64() - page->progress.animationStarted >= 750) {
            // A covered window may not have painted its final frame on the last tick.
            UpdateWindow(window);
            RevealFinish(window, *page);
        }
        return 0;
    }
    if (message == WM_NOTIFY && page && reinterpret_cast<NMHDR*>(lparam)->code == NM_CUSTOMDRAW) {
        return DrawFinishControl(*page, *reinterpret_cast<NMCUSTOMDRAW*>(lparam));
    }
    if (message == WM_COMMAND && page && page->controlsVisible && HIWORD(wparam) == BN_CLICKED) {
        HWND control = reinterpret_cast<HWND>(lparam);
        if (control == page->finish || control == page->close) {
            RequestFinish(window, *page, control == page->finish && SendMessageW(page->launch, BM_GETCHECK, 0, 0) == BST_CHECKED);
        } else if (control == page->minimize) ShowWindow(GetParent(window), SW_MINIMIZE);
        return 0;
    }
    if (message == WM_MOUSEMOVE && page) {
        TRACKMOUSEEVENT tracking{sizeof(tracking), TME_LEAVE, window, 0};
        TrackMouseEvent(&tracking);
        const UINT hovered = CaptionCommand(*page, lparam);
        if (page->hoveredCommand != hovered) {
            page->hoveredCommand = hovered;
            InvalidateCaptionButtons(window, *page);
        }
        return 0;
    }
    if (message == WM_MOUSELEAVE && page) {
        page->hoveredCommand = 0;
        InvalidateCaptionButtons(window, *page);
        return 0;
    }
    if (message == WM_LBUTTONDOWN && page) {
        const int x = static_cast<short>(LOWORD(lparam));
        const int y = static_cast<short>(HIWORD(lparam));
        page->pressedCommand = CaptionCommand(*page, lparam);
        if (page->pressedCommand) {
            page->hoveredCommand = page->pressedCommand;
            SetCapture(window);
            InvalidateCaptionButtons(window, *page);
        }
        else if (x >= 0 && x < MulDiv(504, page->dpi, 96) && y >= 0 && y < MulDiv(48, page->dpi, 96)) {
            HWND parent = GetParent(window);
            ReleaseCapture(); SendMessageW(parent, WM_NCLBUTTONDOWN, HTCAPTION, 0);
        }
        return 0;
    }
    if (message == WM_LBUTTONUP && page) {
        const UINT command = page->pressedCommand;
        page->pressedCommand = 0;
        page->hoveredCommand = CaptionCommand(*page, lparam);
        InvalidateCaptionButtons(window, *page);
        const bool activate = command && GetCapture() == window && CaptionCommand(*page, lparam) == command;
        if (GetCapture() == window) ReleaseCapture();
        if (activate) ShowWindow(GetParent(window), SW_MINIMIZE);
        return 0;
    }
    if ((message == WM_CAPTURECHANGED || message == WM_CANCELMODE) && page) {
        page->pressedCommand = 0;
        InvalidateCaptionButtons(window, *page);
        if (message == WM_CANCELMODE && GetCapture() == window) ReleaseCapture();
        return 0;
    }
    if ((message == WM_PAINT || message == WM_PRINTCLIENT) && page) {
        PAINTSTRUCT paint = {};
        const bool printing = message == WM_PRINTCLIENT;
        HDC dc = printing ? reinterpret_cast<HDC>(wparam) : BeginPaint(window, &paint);
        if (printing) GetClientRect(window, &paint.rcPaint);
        {
            Graphics graphics(page->buffer);
            graphics.ScaleTransform(page->dpi / 96.0f, page->dpi / 96.0f);
            graphics.SetSmoothingMode(SmoothingModeAntiAlias);
            graphics.SetPixelOffsetMode(PixelOffsetModeHalf);
            PaintCaptionButtons(graphics, *page);
            if (page->backdrop) {
                graphics.DrawImage(page->backdrop, Rect(48, 384, 504, 64), MulDiv(48, page->dpi, 96), MulDiv(384, page->dpi, 96), MulDiv(504, page->dpi, 96), MulDiv(64, page->dpi, 96), UnitPixel);
            } else {
                SolidBrush background(page->dark ? Color(255, 11, 10, 9) : Color(255, 255, 255, 255));
                graphics.FillRectangle(&background, 48, 384, 504, 64);
            }
            if (!page->controlsVisible) {
                const int stage = static_cast<int>(reinterpret_cast<INT_PTR>(GetPropW(GetParent(window), L"HarnessInstaller.Stage")));
                const double fraction = reinterpret_cast<UINT_PTR>(GetPropW(GetParent(window), L"HarnessInstaller.ExtractProgress")) / 100.0;
                page->progress.Advance(stage, fraction, GetTickCount64());
                const int percent = static_cast<int>(page->progress.value);
                SolidBrush track(page->dark ? Color(255, 50, 50, 56) : Color(255, 233, 236, 242));
                SolidBrush ink(page->dark ? Color(255, 244, 242, 238) : Color(255, 15, 17, 21));
                SolidBrush muted(page->dark ? Color(255, 140, 140, 148) : Color(255, 97, 102, 107));
                FillProgress(graphics, track, 472.0f);
                FillProgress(graphics, ink, 472.0f * static_cast<REAL>(page->progress.value) / 100);
                FontFamily family(L"Segoe UI");
                Font font(&family, 13, FontStyleRegular, UnitPixel);
                StringFormat centered;
                centered.SetAlignment(StringAlignmentCenter);
                centered.SetLineAlignment(StringAlignmentCenter);
                WCHAR caption[160];
                wsprintfW(caption, page->captions[page->progress.CaptionStage()], percent);
                SetWindowTextW(window, caption);
                graphics.DrawString(caption, -1, &font, RectF(48, 410, 504, 22), &centered, &muted);
            }
        }
        BitBlt(dc, paint.rcPaint.left, paint.rcPaint.top,
               paint.rcPaint.right - paint.rcPaint.left, paint.rcPaint.bottom - paint.rcPaint.top,
               page->bufferDc, paint.rcPaint.left, paint.rcPaint.top, SRCCOPY);
        if (!printing) EndPaint(window, &paint);
        if (page->progress.value == 100) SetPropW(GetParent(window), L"HarnessInstaller.CompletedPercent", reinterpret_cast<HANDLE>(100));
        return 0;
    }
    if (message == WM_NCDESTROY && page) {
        KillTimer(window, 1);
        delete page;
    }
    return DefWindowProcW(window, message, wparam, lparam);
}

// Runs on the NSIS UI thread; the stock installation section runs on its worker.
// Caption colors are opaque ARGB from NSIS; failure preserves the stock page's visibility.
extern "C" __declspec(dllexport) HWND __cdecl InstallerShowProgress(HWND parent, HWND source,
        BOOL dark, UINT dpi, ARGB controlHover, ARGB controlPressed, const WCHAR* brand, const WCHAR* preparing, const WCHAR* extracting,
        const WCHAR* copying, const WCHAR* registering, const WCHAR* cleaning) {
    HINSTANCE module = GetModuleHandleW(nullptr);
    WNDCLASSW type = {};
    type.lpfnWndProc = ProgressProc;
    type.hInstance = module;
    type.lpszClassName = L"HarnessInstallerProgress";
    type.hCursor = LoadCursorW(nullptr, IDC_ARROW);
    RegisterClassW(&type);
    auto* page = new (std::nothrow) ProgressPage{};
    if (!page) return nullptr;
    GdiplusStartupInput startup;
    if (GdiplusStartup(&page->gdiplus, &startup, nullptr) != Ok) { delete page; return nullptr; }
    page->dark = dark != FALSE;
    page->dpi = dpi;
    page->controlHover = controlHover;
    page->controlPressed = controlPressed;
    const WCHAR* captions[] = {preparing, extracting, copying, registering, cleaning};
    for (int i = 0; i < 5; ++i) lstrcpynW(page->captions[i], captions[i], 128);
    page->brand = new Image(brand);
    if (!page->brand || page->brand->GetLastStatus() != Ok) {
        delete page; return nullptr;
    }
    const int size = MulDiv(600, dpi, 96);
    BITMAPINFO info = {};
    info.bmiHeader.biSize = sizeof(BITMAPINFOHEADER);
    info.bmiHeader.biWidth = size;
    info.bmiHeader.biHeight = -size;
    info.bmiHeader.biPlanes = 1;
    info.bmiHeader.biBitCount = 32;
    info.bmiHeader.biCompression = BI_RGB;
    void* pixels = nullptr;
    page->bufferDc = CreateCompatibleDC(nullptr);
    page->bufferBitmap = CreateDIBSection(nullptr, &info, DIB_RGB_COLORS, &pixels, nullptr, 0);
    if (!page->bufferDc || !page->bufferBitmap) { delete page; return nullptr; }
    page->previousBitmap = SelectObject(page->bufferDc, page->bufferBitmap);
    if (!page->previousBitmap) { delete page; return nullptr; }
    // Opaque pixels are shared by GDI+ drawing and the window's GDI blit.
    page->backdrop = new Bitmap(size, size, PixelFormat32bppPARGB);
    page->buffer = new Bitmap(size, size, size * 4, PixelFormat32bppPARGB, static_cast<BYTE*>(pixels));
    if (!page->backdrop || !page->buffer || page->buffer->GetLastStatus() != Ok) { delete page; return nullptr; }
    const bool fullFrameBrand = page->brand->GetWidth() == page->brand->GetHeight();
    {
        Graphics bg(page->backdrop);
        bg.ScaleTransform(dpi / 96.0f, dpi / 96.0f);
        bg.SetSmoothingMode(SmoothingModeAntiAlias);
        bg.SetInterpolationMode(InterpolationModeHighQualityBicubic);
        bg.SetPixelOffsetMode(PixelOffsetModeHalf);
        if (fullFrameBrand) {
            bg.DrawImage(page->brand, Rect(0, 0, 600, 600));
        } else {
            PaintForgeBackdrop(bg, page->dark);
        }
    }
    {
        // Static artwork stays in the buffer for this page's lifetime.
        Graphics graphics(page->buffer);
        graphics.ScaleTransform(dpi / 96.0f, dpi / 96.0f);
        graphics.SetSmoothingMode(SmoothingModeAntiAlias);
        graphics.SetInterpolationMode(InterpolationModeHighQualityBicubic);
        graphics.SetPixelOffsetMode(PixelOffsetModeHalf);
        graphics.DrawImage(page->backdrop, Rect(0, 0, 600, 600));
        if (!fullFrameBrand) {
            graphics.DrawImage(page->brand, Rect(0, 174, 600, 196));
        }
        PaintCaptionButtons(graphics, *page);
    }
    delete page->brand;
    page->brand = nullptr;
    HWND window = CreateWindowExW(WS_EX_CONTROLPARENT, type.lpszClassName, L"", WS_CHILD | WS_CLIPCHILDREN,
        0, 0, MulDiv(600, dpi, 96), MulDiv(600, dpi, 96), parent, nullptr, module, page);
    if (!window) { delete page; return nullptr; }
    if (!SetTimer(window, 1, 16, nullptr)) { DestroyWindow(window); return nullptr; }
    // Keep the stock page available until the replacement is fully constructed.
    HWND stockPage = GetParent(source);
    if (!SetWindowSubclass(stockPage, HiddenPageProc, 1, 0)) {
        DestroyWindow(window); return nullptr;
    }
    ShowWindow(stockPage, SW_HIDE);
    ShowWindow(window, SW_SHOW);
    return window;
}

// Called from the instfiles leave callback on success. Timer paints finish the
// animation while USER32 continues dispatching the current move or menu.
extern "C" __declspec(dllexport) BOOL __cdecl InstallerFinishProgress(HWND window, LPCWSTR finish, LPCWSTR launch) {
    auto* page = reinterpret_cast<ProgressPage*>(GetWindowLongPtrW(window, GWLP_USERDATA));
    if (!page) return FALSE;
    if (page->progress.succeeded) return TRUE;
    const auto scaled = [&](int n) { return MulDiv(n,page->dpi,96); };
    page->finishFont = CreateFontW(-scaled(15),0,0,0,FW_MEDIUM,0,0,0,DEFAULT_CHARSET,0,0,CLEARTYPE_QUALITY,0,L"Segoe UI");
    page->launchFont = CreateFontW(-scaled(14),0,0,0,FW_NORMAL,0,0,0,DEFAULT_CHARSET,0,0,CLEARTYPE_QUALITY,0,L"Segoe UI");
    if (!page->finishFont || !page->launchFont) return FALSE;
    HDC dc = GetDC(window);
    if (!dc) return FALSE;
    HGDIOBJ old = SelectObject(dc,page->launchFont);
    SIZE size = {};
    const BOOL measured = GetTextExtentPoint32W(dc,launch,lstrlenW(launch),&size);
    SelectObject(dc,old); ReleaseDC(window,dc);
    if (!measured) return FALSE;
    const int launchWidth = std::min(scaled(600),static_cast<int>(size.cx) + scaled(42));
    auto button = [&](INT_PTR id, LPCWSTR title, DWORD style, int x, int y, int w, int h, HFONT font) {
        HWND child = CreateWindowW(L"BUTTON",title,WS_CHILD|WS_TABSTOP|style,x,y,w,h,window,reinterpret_cast<HMENU>(id),GetModuleHandleW(nullptr),nullptr);
        if (child) SendMessageW(child,WM_SETFONT,reinterpret_cast<WPARAM>(font),FALSE);
        return child;
    };
    page->finish = button(0x6100,finish,BS_DEFPUSHBUTTON,scaled(240),scaled(490),scaled(120),scaled(44),page->finishFont);
    page->launch = button(0x6101,launch,BS_AUTOCHECKBOX,(scaled(600)-launchWidth)/2,scaled(438),launchWidth,scaled(32),page->launchFont);
    page->minimize = button(0x6102,L"\x2212",BS_PUSHBUTTON,scaled(504),scaled(8),scaled(40),scaled(32),page->finishFont);
    page->close = button(0x6103,L"\x00d7",BS_PUSHBUTTON,scaled(548),scaled(8),scaled(40),scaled(32),page->finishFont);
    if (!page->finish || !page->launch || !page->minimize || !page->close) return FALSE;
    SendMessageW(page->launch,BM_SETCHECK,BST_CHECKED,0);
    SetPropW(GetParent(window), L"HarnessInstaller.Succeeded", reinterpret_cast<HANDLE>(1));
    page->progress.Complete(GetTickCount64());
    return TRUE;
}

// Reading consumes one explicit Finish/Close action so a failed launch can retry.
extern "C" __declspec(dllexport) int __cdecl InstallerTakeFinishChoice(HWND window) {
    auto* page = reinterpret_cast<ProgressPage*>(GetWindowLongPtrW(window,GWLP_USERDATA));
    if (!page) return -1;
    int choice = page->finishChoice;
    page->finishChoice = -1;
    return choice;
}

static LRESULT CALLBACK FrameProc(HWND window, UINT message, WPARAM wparam,
                                 LPARAM lparam, UINT_PTR id, DWORD_PTR) {
    if (message == WM_COMMAND && HIWORD(wparam) == BN_CLICKED) {
        HWND progress = FindWindowExW(window, nullptr, L"HarnessInstallerProgress", nullptr);
        auto* page = reinterpret_cast<ProgressPage*>(GetWindowLongPtrW(progress, GWLP_USERDATA));
        HWND control = reinterpret_cast<HWND>(lparam);
        if (page && page->controlsVisible) {
            // IsDialogMessage can route Enter to the outer NSIS dialog.
            if (control && GetParent(control) == progress)
                return SendMessageW(progress, WM_COMMAND, wparam, lparam);
            if (LOWORD(wparam) == IDOK) {
                RequestFinish(progress, *page, SendMessageW(page->launch, BM_GETCHECK, 0, 0) == BST_CHECKED);
                return 0;
            }
        }
    }
    if (message == WM_NCCALCSIZE && wparam) return 0;
    if (message == WM_ERASEBKGND) {
        HDC dc = reinterpret_cast<HDC>(wparam);
        RECT rc = {};
        GetClientRect(window, &rc);
        HBRUSH brush = CreateSolidBrush(RGB(11, 10, 9));
        FillRect(dc, &rc, brush);
        DeleteObject(brush);
        return 1;
    }
    // Activation must not repaint the standard frame over the custom client area.
    if (message == WM_NCACTIVATE) return DefSubclassProc(window, message, wparam, -1);
    if (message == WM_NCHITTEST) {
        const LRESULT hit = DefSubclassProc(window, message, wparam, lparam);
        // The installer has a fixed size; its page provides the drag area.
        return hit >= HTLEFT && hit <= HTBOTTOMRIGHT ? HTCLIENT : hit;
    }
    if (message == WM_NCDESTROY) {
        RemoveWindowSubclass(window, FrameProc, id);
    }
    return DefSubclassProc(window, message, wparam, lparam);
}

extern "C" __declspec(dllexport) HRESULT __cdecl InstallerApplyFrame(HWND window) {
    // NSIS may release its DLL reference before the window receives WM_NCDESTROY.
    HMODULE module = nullptr;
    if (!GetModuleHandleExW(GET_MODULE_HANDLE_EX_FLAG_PIN | GET_MODULE_HANDLE_EX_FLAG_FROM_ADDRESS,
                           reinterpret_cast<LPCWSTR>(&FrameProc), &module)) return E_FAIL;
    if (!SetWindowSubclass(window, FrameProc, 1, 0)) return E_FAIL;
    const int stockControls[] = {1, 2, 3, 1028, 1256, 1034, 1035, 1036, 1037, 1038, 1039};
    for (int id : stockControls) {
        HWND child = GetDlgItem(window, id);
        if (child) {
            if (!SetWindowSubclass(child, HiddenPageProc, 1, 0)) return E_FAIL;
            ShowWindow(child, SW_HIDE);
        }
    }
    return ApplyInstallerDwmFrame(window);
}

// Present the first interactive page after resource preparation without keeping the installer topmost.
extern "C" __declspec(dllexport) BOOL __cdecl InstallerPresentWelcome(HWND window) {
    if (!IsWindowVisible(window)) return FALSE;
    if (!SetWindowPos(window, HWND_TOP, 0, 0, 0, 0,
                      SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE)) return FALSE;
    if (GetForegroundWindow() != window) {
        FLASHWINFO flash = {sizeof(flash), window, FLASHW_TRAY | FLASHW_TIMERNOFG, 0, 0};
        FlashWindowEx(&flash);
    }
    SetPropW(window, L"HarnessInstaller.Presented", reinterpret_cast<HANDLE>(1));
    return TRUE;
}

// ── Native GDI+ Stitch Welcome & Location Page (single opaque DIBSection, zero bleed-through) ──

namespace {

enum WelcomeHit {
    WH_NONE = 0,
    WH_TAB_WELCOME,
    WH_TAB_LOCATION,
    WH_MINIMIZE,
    WH_CLOSE,
    WH_CHOOSE,
    WH_INSTALL,
    WH_BROWSE,
    WH_BACK,
};

struct WelcomePage {
    HWND frame = nullptr;
    bool dark = true;
    bool locationMode = false;
    UINT dpi = 96;
    ULONG_PTR gdiplus = 0;
    Bitmap* backdrop = nullptr;
    Bitmap* buffer = nullptr;
    HDC bufferDc = nullptr;
    HBITMAP bufferBitmap = nullptr;
    HGDIOBJ previousBitmap = nullptr;
    HWND edit = nullptr;
    HFONT editFont = nullptr;
    HBRUSH editBrush = nullptr;
    WelcomeHit hovered = WH_NONE;
    WelcomeHit pressed = WH_NONE;
    std::wstring chooseLabel = L"Choose location";
    std::wstring installLabel = L"Install now";
    std::wstring browseLabel = L"Browse";
    std::wstring backLabel = L"Back";
    std::wstring initialPath;
    std::wstring statusText;
    bool statusError = false;
    bool installRequested = false;

    ~WelcomePage() {
        if (editBrush) DeleteObject(editBrush);
        if (editFont) DeleteObject(editFont);
        delete buffer;
        delete backdrop;
        if (previousBitmap) SelectObject(bufferDc, previousBitmap);
        if (bufferBitmap) DeleteObject(bufferBitmap);
        if (bufferDc) DeleteDC(bufferDc);
        if (gdiplus) GdiplusShutdown(gdiplus);
    }
};

static void AddRoundedRect(GraphicsPath& path, REAL x, REAL y, REAL w, REAL h, REAL r) {
    const REAL d = r * 2.0f;
    path.AddArc(x, y, d, d, 180.0f, 90.0f);
    path.AddArc(x + w - d, y, d, d, 270.0f, 90.0f);
    path.AddArc(x + w - d, y + h - d, d, d, 0.0f, 90.0f);
    path.AddArc(x, y + h - d, d, d, 90.0f, 90.0f);
    path.CloseFigure();
}

static bool PtInRectF(REAL px, REAL py, REAL x, REAL y, REAL w, REAL h) {
    return px >= x && px < x + w && py >= y && py < y + h;
}

static WelcomeHit WelcomeHitTest(const WelcomePage& page, LPARAM lparam) {
    const REAL x = static_cast<REAL>(static_cast<short>(LOWORD(lparam))) * 96.0f / page.dpi;
    const REAL y = static_cast<REAL>(static_cast<short>(HIWORD(lparam))) * 96.0f / page.dpi;
    if (PtInRectF(x, y, 512.0f, 8.0f, 36.0f, 32.0f)) return WH_MINIMIZE;
    if (PtInRectF(x, y, 552.0f, 8.0f, 36.0f, 32.0f)) return WH_CLOSE;
    if (PtInRectF(x, y, 18.0f, 13.0f, 70.0f, 22.0f)) return WH_TAB_WELCOME;
    if (PtInRectF(x, y, 96.0f, 13.0f, 64.0f, 22.0f)) return WH_TAB_LOCATION;
    if (!page.locationMode) {
        if (PtInRectF(x, y, 220.0f, 424.0f, 160.0f, 30.0f)) return WH_CHOOSE;
        if (PtInRectF(x, y, 220.0f, 464.0f, 160.0f, 42.0f)) return WH_INSTALL;
    } else {
        if (PtInRectF(x, y, 456.0f, 434.0f, 80.0f, 34.0f)) return WH_BROWSE;
        if (PtInRectF(x, y, 212.0f, 482.0f, 84.0f, 38.0f)) return WH_BACK;
        if (PtInRectF(x, y, 308.0f, 482.0f, 140.0f, 38.0f)) return WH_INSTALL;
    }
    return WH_NONE;
}

static void DrawWelcomePill(Graphics& g, REAL x, REAL y, REAL w, REAL h, REAL r,
                            const Color& fill, const Color* stroke, const WCHAR* text,
                            Font& font, const Color& ink) {
    GraphicsPath path;
    AddRoundedRect(path, x, y, w, h, r);
    if (fill.GetA() > 0) {
        SolidBrush brush(fill);
        g.FillPath(&brush, &path);
    }
    if (stroke) {
        Pen pen(*stroke, 1.0f);
        g.DrawPath(&pen, &path);
    }
    StringFormat fmt;
    fmt.SetAlignment(StringAlignmentCenter);
    fmt.SetLineAlignment(StringAlignmentCenter);
    SolidBrush inkBrush(ink);
    g.DrawString(text, -1, &font, RectF(x, y, w, h), &fmt, &inkBrush);
}

static void PaintWelcome(const WelcomePage& page) {
    Graphics g(page.buffer);
    g.ScaleTransform(page.dpi / 96.0f, page.dpi / 96.0f);
    g.SetSmoothingMode(SmoothingModeAntiAlias);
    g.SetInterpolationMode(InterpolationModeHighQualityBicubic);
    g.SetPixelOffsetMode(PixelOffsetModeHalf);
    g.SetTextRenderingHint(TextRenderingHintClearTypeGridFit);

    g.DrawImage(page.backdrop, Rect(0, 0, 600, 600));

    FontFamily ui(L"Segoe UI");
    Font tabFont(&ui, 11.5f, FontStyleRegular, UnitPixel);
    Font smallFont(&ui, 12.5f, FontStyleRegular, UnitPixel);
    Font ctaFont(&ui, 14.0f, FontStyleBold, UnitPixel);
    Font glyphFont(&ui, 15.0f, FontStyleRegular, UnitPixel);
    Font labelFont(&ui, 11.5f, FontStyleBold, UnitPixel);

    const Color activePill(255, 39, 39, 43);
    const Color activeBorder(255, 58, 58, 64);
    const Color hoverBg(180, 39, 39, 43);
    const Color textPrimary(255, 244, 242, 238);
    const Color textMuted(255, 140, 140, 148);
    const Color ctaBg(255, 244, 242, 238);
    const Color ctaHover(255, 255, 255, 255);
    const Color ctaPressed(255, 224, 220, 214);
    const Color ctaInk(255, 17, 17, 18);
    const Color noFill(0, 0, 0, 0);

    // Top-left step strip: Welcome | Location | Progress | Finish
    const bool wAct = !page.locationMode;
    DrawWelcomePill(g, 18, 13, 70, 22, 5, wAct ? activePill : (page.hovered == WH_TAB_WELCOME ? hoverBg : noFill),
        wAct ? &activeBorder : nullptr, L"Welcome", tabFont, wAct ? textPrimary : textMuted);
    DrawWelcomePill(g, 96, 13, 64, 22, 5, !wAct ? activePill : (page.hovered == WH_TAB_LOCATION ? hoverBg : noFill),
        !wAct ? &activeBorder : nullptr, L"Location", tabFont, !wAct ? textPrimary : textMuted);
    DrawWelcomePill(g, 168, 13, 58, 22, 5, noFill, nullptr, L"Progress", tabFont, textMuted);
    DrawWelcomePill(g, 234, 13, 46, 22, 5, noFill, nullptr, L"Finish", tabFont, textMuted);

    // Top-right window controls (drawn cleanly over nebula, no black boxes at rest)
    const Color minFill = page.hovered == WH_MINIMIZE ? Color(200, 39, 39, 43) : noFill;
    const Color closeFill = page.hovered == WH_CLOSE ? Color(255, 242, 90, 90) : noFill;
    const Color closeInk = page.hovered == WH_CLOSE ? Color(255, 31, 7, 7) : textMuted;
    DrawWelcomePill(g, 512, 8, 36, 32, 6, minFill, nullptr, L"\x2212", glyphFont,
        page.hovered == WH_MINIMIZE ? textPrimary : textMuted);
    DrawWelcomePill(g, 552, 8, 36, 32, 6, closeFill, nullptr, L"\x00d7", glyphFont, closeInk);

    if (!page.locationMode) {
        // State 1: Welcome actions right below the info card (matches forge_windows_installer/code.html)
        const Color chooseFill = page.hovered == WH_CHOOSE ? Color(210, 39, 39, 43) : noFill;
        DrawWelcomePill(g, 220, 424, 160, 30, 8, chooseFill, nullptr, page.chooseLabel.c_str(),
            smallFont, page.hovered == WH_CHOOSE ? textPrimary : textMuted);

        const Color installFill = page.pressed == WH_INSTALL ? ctaPressed
            : page.hovered == WH_INSTALL ? ctaHover : ctaBg;
        DrawWelcomePill(g, 220, 464, 160, 42, 12, installFill, nullptr, page.installLabel.c_str(), ctaFont, ctaInk);
    } else {
        // State 2: Location picker
        SolidBrush mutedBrush(textMuted);
        g.DrawString(L"Installation folder", -1, &labelFont, PointF(64.0f, 412.0f), &mutedBrush);
        GraphicsPath editBox;
        AddRoundedRect(editBox, 64.0f, 434.0f, 384.0f, 34.0f, 8.0f);
        SolidBrush editFill(Color(255, 23, 23, 25));
        Pen editBorder(Color(255, 58, 58, 64), 1.0f);
        g.FillPath(&editFill, &editBox);
        g.DrawPath(&editBorder, &editBox);

        const Color browseFill = page.hovered == WH_BROWSE ? Color(255, 50, 50, 56) : Color(255, 39, 39, 43);
        DrawWelcomePill(g, 456, 434, 80, 34, 8, browseFill, &activeBorder, page.browseLabel.c_str(), smallFont, textPrimary);

        const Color backFill = page.hovered == WH_BACK ? Color(255, 50, 50, 56) : Color(255, 39, 39, 43);
        DrawWelcomePill(g, 212, 482, 84, 38, 10, backFill, &activeBorder, page.backLabel.c_str(), smallFont, textPrimary);

        const Color installFill = page.pressed == WH_INSTALL ? ctaPressed
            : page.hovered == WH_INSTALL ? ctaHover : ctaBg;
        DrawWelcomePill(g, 308, 482, 140, 38, 10, installFill, nullptr, page.installLabel.c_str(), ctaFont, ctaInk);

        if (!page.statusText.empty()) {
            SolidBrush statusBrush(page.statusError ? Color(255, 242, 90, 90) : Color(255, 34, 197, 94));
            StringFormat sf;
            sf.SetAlignment(StringAlignmentCenter);
            g.DrawString(page.statusText.c_str(), -1, &tabFont, RectF(48, 528, 504, 24), &sf, &statusBrush);
        }
    }
}

static void SetWelcomeMode(HWND window, WelcomePage& page, bool locationMode) {
    page.locationMode = locationMode;
    if (page.edit) {
        ShowWindow(page.edit, locationMode ? SW_SHOW : SW_HIDE);
        if (locationMode) SetFocus(page.edit);
    }
    InvalidateRect(window, nullptr, FALSE);
}

static void PickWelcomeFolder(HWND window, WelcomePage& page) {
    IFileOpenDialog* dialog = nullptr;
    if (FAILED(CoCreateInstance(CLSID_FileOpenDialog, nullptr, CLSCTX_INPROC_SERVER, IID_PPV_ARGS(&dialog))) || !dialog) {
        return;
    }
    DWORD options = 0;
    if (SUCCEEDED(dialog->GetOptions(&options))) {
        dialog->SetOptions(options | FOS_PICKFOLDERS | FOS_FORCEFILESYSTEM);
    }
    dialog->SetTitle(page.chooseLabel.c_str());
    if (SUCCEEDED(dialog->Show(page.frame ? page.frame : GetParent(window)))) {
        IShellItem* item = nullptr;
        if (SUCCEEDED(dialog->GetResult(&item)) && item) {
            PWSTR path = nullptr;
            if (SUCCEEDED(item->GetDisplayName(SIGDN_FILESYSPATH, &path)) && path) {
                if (page.edit) SetWindowTextW(page.edit, path);
                page.statusText = L"Valid per-user path selected";
                page.statusError = false;
                CoTaskMemFree(path);
            }
            item->Release();
        }
    }
    dialog->Release();
    InvalidateRect(window, nullptr, FALSE);
}

static void TriggerWelcomeInstall(HWND window, WelcomePage& page) {
    if (page.installRequested) return;
    page.installRequested = true;
    PostMessageW(page.frame ? page.frame : GetParent(window), WM_NOTIFY_OUTER_NEXT, 1, 0);
}

static LRESULT CALLBACK WelcomeProc(HWND window, UINT message, WPARAM wparam, LPARAM lparam) {
    auto* page = reinterpret_cast<WelcomePage*>(GetWindowLongPtrW(window, GWLP_USERDATA));
    if (message == WM_CREATE) {
        page = static_cast<WelcomePage*>(reinterpret_cast<CREATESTRUCTW*>(lparam)->lpCreateParams);
        SetWindowLongPtrW(window, GWLP_USERDATA, reinterpret_cast<LONG_PTR>(page));
        return 0;
    }
    if (message == WM_ERASEBKGND) return 1;
    if (message == WM_CTLCOLOREDIT && page && page->editBrush) {
        HDC dc = reinterpret_cast<HDC>(wparam);
        SetTextColor(dc, RGB(244, 242, 238));
        SetBkColor(dc, RGB(23, 23, 25));
        return reinterpret_cast<LRESULT>(page->editBrush);
    }
    if (message == WM_MOUSEMOVE && page) {
        TRACKMOUSEEVENT tracking{sizeof(tracking), TME_LEAVE, window, 0};
        TrackMouseEvent(&tracking);
        const WelcomeHit hit = WelcomeHitTest(*page, lparam);
        if (hit != page->hovered) {
            page->hovered = hit;
            SetCursor(LoadCursorW(nullptr, hit == WH_NONE ? IDC_ARROW : IDC_HAND));
            InvalidateRect(window, nullptr, FALSE);
        }
        return 0;
    }
    if (message == WM_MOUSELEAVE && page) {
        page->hovered = WH_NONE;
        page->pressed = WH_NONE;
        InvalidateRect(window, nullptr, FALSE);
        return 0;
    }
    if (message == WM_LBUTTONDOWN && page) {
        const WelcomeHit hit = WelcomeHitTest(*page, lparam);
        if (hit != WH_NONE) {
            page->pressed = hit;
            SetCapture(window);
            InvalidateRect(window, nullptr, FALSE);
        } else {
            const REAL y = static_cast<REAL>(static_cast<short>(HIWORD(lparam))) * 96.0f / page->dpi;
            if (y >= 0.0f && y < 48.0f) {
                ReleaseCapture();
                SendMessageW(page->frame ? page->frame : GetParent(window), WM_NCLBUTTONDOWN, HTCAPTION, 0);
            }
        }
        return 0;
    }
    if (message == WM_LBUTTONUP && page) {
        const WelcomeHit wasPressed = page->pressed;
        page->pressed = WH_NONE;
        if (GetCapture() == window) ReleaseCapture();
        const WelcomeHit hit = WelcomeHitTest(*page, lparam);
        if (wasPressed != WH_NONE && hit == wasPressed) {
            switch (hit) {
                case WH_MINIMIZE: ShowWindow(page->frame ? page->frame : GetParent(window), SW_MINIMIZE); break;
                case WH_CLOSE: PostMessageW(page->frame ? page->frame : GetParent(window), WM_CLOSE, 0, 0); break;
                case WH_TAB_WELCOME:
                case WH_BACK: SetWelcomeMode(window, *page, false); break;
                case WH_TAB_LOCATION:
                case WH_CHOOSE: SetWelcomeMode(window, *page, true); break;
                case WH_BROWSE: PickWelcomeFolder(window, *page); break;
                case WH_INSTALL: TriggerWelcomeInstall(window, *page); break;
                default: break;
            }
        }
        InvalidateRect(window, nullptr, FALSE);
        return 0;
    }
    if (message == WM_KEYDOWN && page) {
        if (wparam == VK_RETURN) { TriggerWelcomeInstall(window, *page); return 0; }
        if (wparam == VK_ESCAPE) { PostMessageW(page->frame ? page->frame : GetParent(window), WM_CLOSE, 0, 0); return 0; }
    }
    if ((message == WM_PAINT || message == WM_PRINTCLIENT) && page) {
        PAINTSTRUCT paint = {};
        const bool printing = message == WM_PRINTCLIENT;
        HDC dc = printing ? reinterpret_cast<HDC>(wparam) : BeginPaint(window, &paint);
        if (printing) GetClientRect(window, &paint.rcPaint);
        PaintWelcome(*page);
        BitBlt(dc, paint.rcPaint.left, paint.rcPaint.top,
               paint.rcPaint.right - paint.rcPaint.left, paint.rcPaint.bottom - paint.rcPaint.top,
               page->bufferDc, paint.rcPaint.left, paint.rcPaint.top, SRCCOPY);
        if (!printing) EndPaint(window, &paint);
        return 0;
    }
    if (message == WM_NCDESTROY && page) {
        delete page;
    }
    return DefWindowProcW(window, message, wparam, lparam);
}

} // namespace

extern "C" __declspec(dllexport) HWND __cdecl InstallerShowWelcome(
    HWND parent, HWND dialog, BOOL dark, UINT dpi, const WCHAR* backdropPath,
    const WCHAR* initialPath, const WCHAR* chooseLabel, const WCHAR* installLabel,
    const WCHAR* browseLabel, const WCHAR* backLabel) {
    HINSTANCE module = GetModuleHandleW(nullptr);
    WNDCLASSW type = {};
    type.lpfnWndProc = WelcomeProc;
    type.hInstance = module;
    type.lpszClassName = L"HarnessInstallerWelcome";
    type.hCursor = LoadCursorW(nullptr, IDC_ARROW);
    RegisterClassW(&type);
    auto* page = new (std::nothrow) WelcomePage{};
    if (!page) return nullptr;
    GdiplusStartupInput startup;
    if (GdiplusStartup(&page->gdiplus, &startup, nullptr) != Ok) { delete page; return nullptr; }
    page->frame = parent;
    page->dark = dark != FALSE;
    page->dpi = dpi ? dpi : 96;
    if (initialPath) page->initialPath = initialPath;
    if (chooseLabel && *chooseLabel) page->chooseLabel = chooseLabel;
    if (installLabel && *installLabel) page->installLabel = installLabel;
    if (browseLabel && *browseLabel) page->browseLabel = browseLabel;
    if (backLabel && *backLabel) page->backLabel = backLabel;
    const int size = MulDiv(600, page->dpi, 96);
    Image* loaded = backdropPath && *backdropPath ? new Image(backdropPath) : nullptr;
    if (!loaded || loaded->GetLastStatus() != Ok) { delete loaded; delete page; return nullptr; }
    BITMAPINFO info = {};
    info.bmiHeader.biSize = sizeof(BITMAPINFOHEADER);
    info.bmiHeader.biWidth = size;
    info.bmiHeader.biHeight = -size;
    info.bmiHeader.biPlanes = 1;
    info.bmiHeader.biBitCount = 32;
    info.bmiHeader.biCompression = BI_RGB;
    void* pixels = nullptr;
    page->bufferDc = CreateCompatibleDC(nullptr);
    page->bufferBitmap = CreateDIBSection(nullptr, &info, DIB_RGB_COLORS, &pixels, nullptr, 0);
    if (!page->bufferDc || !page->bufferBitmap) { delete loaded; delete page; return nullptr; }
    page->previousBitmap = SelectObject(page->bufferDc, page->bufferBitmap);
    page->backdrop = new Bitmap(size, size, PixelFormat32bppPARGB);
    page->buffer = new Bitmap(size, size, size * 4, PixelFormat32bppPARGB, static_cast<BYTE*>(pixels));
    if (!page->backdrop || !page->buffer || page->buffer->GetLastStatus() != Ok) {
        delete loaded; delete page; return nullptr;
    }
    {
        Graphics bg(page->backdrop);
        bg.SetInterpolationMode(InterpolationModeHighQualityBicubic);
        bg.DrawImage(loaded, Rect(0, 0, size, size));
    }
    delete loaded;
    HWND host = dialog ? dialog : parent;
    HWND window = CreateWindowExW(WS_EX_CONTROLPARENT, type.lpszClassName, L"",
        WS_CHILD | WS_CLIPCHILDREN | WS_VISIBLE, 0, 0, size, size, host, nullptr, module, page);
    if (!window) { delete page; return nullptr; }
    page->editFont = CreateFontW(-MulDiv(12, page->dpi, 96), 0, 0, 0, FW_NORMAL, 0, 0, 0,
        DEFAULT_CHARSET, 0, 0, CLEARTYPE_QUALITY, 0, L"Consolas");
    page->editBrush = CreateSolidBrush(RGB(23, 23, 25));
    page->edit = CreateWindowW(L"EDIT", page->initialPath.c_str(),
        WS_CHILD | WS_TABSTOP | ES_AUTOHSCROLL,
        MulDiv(74, page->dpi, 96), MulDiv(442, page->dpi, 96),
        MulDiv(364, page->dpi, 96), MulDiv(20, page->dpi, 96),
        window, reinterpret_cast<HMENU>(0x6201), module, nullptr);
    if (page->edit && page->editFont) {
        SendMessageW(page->edit, WM_SETFONT, reinterpret_cast<WPARAM>(page->editFont), FALSE);
    }
    SetFocus(window);
    return window;
}

extern "C" __declspec(dllexport) int __cdecl InstallerGetWelcomePath(HWND window, WCHAR* outBuffer, int maxChars) {
    if (!window || !outBuffer || maxChars <= 0) return 0;
    auto* page = reinterpret_cast<WelcomePage*>(GetWindowLongPtrW(window, GWLP_USERDATA));
    if (!page || !page->edit) return 0;
    return GetWindowTextW(page->edit, outBuffer, maxChars);
}

extern "C" __declspec(dllexport) void __cdecl InstallerSetWelcomeMode(HWND window, BOOL locationMode) {
    if (!window) return;
    auto* page = reinterpret_cast<WelcomePage*>(GetWindowLongPtrW(window, GWLP_USERDATA));
    if (!page) return;
    SetWelcomeMode(window, *page, locationMode != FALSE);
}

extern "C" __declspec(dllexport) void __cdecl InstallerSetWelcomeStatus(HWND window, LPCWSTR status, BOOL isError) {
    if (!window) return;
    auto* page = reinterpret_cast<WelcomePage*>(GetWindowLongPtrW(window, GWLP_USERDATA));
    if (!page) return;
    page->statusText = status ? status : L"";
    page->statusError = isError != FALSE;
    if (page->statusError) page->installRequested = false;
    InvalidateRect(window, nullptr, FALSE);
}
