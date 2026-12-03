import { Button, Dialog, DialogBody, MenuItem } from "@blueprintjs/core";

import {
  type DetectedColor,
  XlsxLayoutError,
  convertXlsxToAutoFightJson,
  detectXlsxPalette,
} from "features/auto-fight-gen/convert";
import { NewUserGuide } from "features/auto-fight-gen/NewUserGuide";
import { ChangeEventHandler, FC, useRef, useState } from "react";

import { useTranslation } from "../../../i18n/i18n";
import { AppToaster } from "../../Toaster";
import { updateOperationDocTitle } from "./updateDocTitle";

const GUIDE_ACKNOWLEDGED_REVISION_KEY = "import.guide.acknowledgedRevision";

const isGuideAcknowledged = (revision: string): boolean => {
  try {
    return localStorage.getItem(GUIDE_ACKNOWLEDGED_REVISION_KEY) === revision;
  } catch {
    return false;
  }
};

const acknowledgeGuide = (revision: string) => {
  try {
    localStorage.setItem(GUIDE_ACKNOWLEDGED_REVISION_KEY, revision);
  } catch {
    // localStorage may be unavailable in private browsing mode.
  }
};

export const XlsxImporter: FC<{ onImport: (content: string) => void }> = ({ onImport }) => {
  const messages = useTranslation().components.editor.source.XlsxImporter;
  const guideRevision = messages.newUserGuide.revision;
  const inputRef = useRef<HTMLInputElement>(null);
  const [isGuideOpen, setIsGuideOpen] = useState(false);
  const [isMappingOpen, setIsMappingOpen] = useState(false);
  const [pendingBuffer, setPendingBuffer] = useState<ArrayBuffer | null>(null);
  const [pendingFileName, setPendingFileName] = useState<string>("");
  const [palette, setPalette] = useState<DetectedColor[]>([]);
  const [colorOrder, setColorOrder] = useState<string[]>([]);

  const reportImportFailure = (error: unknown) => {
    console.warn("Failed to convert xlsx into JSON", error);
    AppToaster.show({
      message: error instanceof XlsxLayoutError
        ? messages.invalid_row({ row: error.row, reason: messages[error.reason] })
        : messages.import_failed,
      intent: "danger",
    });
  };

  const handleUpload: ChangeEventHandler<HTMLInputElement> = async (event) => {
    const file = event.target.files?.[0];
    if (!file) {
      return;
    }

    try {
      const buffer = await file.arrayBuffer();
      const defaultColorHex = ((): string => {
        try {
          const v = localStorage.getItem("import.defaultColor");
          return v && /^#?[0-9A-Fa-f]{6}$/.test(v) ? (v.startsWith("#") ? v : `#${v}`) : "#FFFFFF";
        } catch {
          return "#FFFFFF";
        }
      })();

      // 先转换（buffer 干净，不受后续 detectXlsxPalette 的 xlsx 全局状态污染）
      const json = convertXlsxToAutoFightJson(buffer, { defaultColorHex });

      // 再检测颜色（可能污染 xlsx 全局状态，但转换已完成，不影响无颜色场景）
      const pal = detectXlsxPalette(buffer, {
        colorType: "fill",
        defaultColorHex,
      });
      if (pal.length > 0) {
        setPendingBuffer(buffer);
        setPendingFileName(file.name);
        setPalette(pal);
        setColorOrder(pal.map((p) => p.rgb));
        setIsMappingOpen(true);
        return;
      }

      const jsonWithTitle = updateOperationDocTitle(json, file.name);
      onImport(jsonWithTitle);
      AppToaster.show({
        message: messages.import_success,
        intent: "success",
      });
    } catch (error) {
      reportImportFailure(error);
    } finally {
      if (inputRef.current) {
        inputRef.current.value = "";
      }
    }
  };

  const confirmMapping = async () => {
    if (!pendingBuffer) {
      setIsMappingOpen(false);
      return;
    }
    try {
      const tokens = colorOrder.map((_, idx) => String.fromCharCode("A".charCodeAt(0) + idx));
      // 读取默认颜色（import.defaultColor）
      const defaultColorHex = ((): string => {
        try {
          const v = localStorage.getItem("import.defaultColor");
          return v && /^#?[0-9A-Fa-f]{6}$/.test(v) ? (v.startsWith("#") ? v : `#${v}`) : "#FFFFFF";
        } catch {
          return "#FFFFFF";
        }
      })();

      const json = convertXlsxToAutoFightJson(pendingBuffer.slice(0), {
        useColor: true,
        colorType: "fill",
        colorList: tokens,
        paletteHexList: colorOrder,
        colorTokenList: tokens,
        defaultColorHex,
      });
      const jsonWithTitle = updateOperationDocTitle(json, pendingFileName);
      onImport(jsonWithTitle);
      AppToaster.show({
        message: messages.import_success,
        intent: "success",
      });
    } catch (error) {
      reportImportFailure(error);
    } finally {
      setIsMappingOpen(false);
      setPendingBuffer(null);
      setPendingFileName("");
      setPalette([]);
      setColorOrder([]);
    }
  };

  const cancelMapping = () => {
    setIsMappingOpen(false);
    setPendingBuffer(null);
    setPendingFileName("");
    setPalette([]);
    setColorOrder([]);
  };

  return (
    <>
      <MenuItem
        icon="th"
        shouldDismissPopover={false}
        onClick={() => {
          if (isGuideAcknowledged(guideRevision)) {
            inputRef.current?.click();
            return;
          }
          setIsGuideOpen(true);
        }}
        text={
          <>
            {messages.import_xlsx}
            <input
              className="hidden"
              type="file"
              accept="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,.xlsx"
              ref={inputRef}
              onChange={handleUpload}
            />
          </>
        }
      />

      <NewUserGuide
        isOpen={isGuideOpen}
        onClose={() => setIsGuideOpen(false)}
        onAcknowledge={() => {
          acknowledgeGuide(guideRevision);
          setIsGuideOpen(false);
          inputRef.current?.click();
        }}
      />

      <Dialog isOpen={isMappingOpen} onClose={cancelMapping} title="敌人颜色顺序">
        <DialogBody>
          <div className="mb-2">已检测到以下敌人颜色，请设置敌方目标顺序：</div>
          {palette.length > 0 && (
            <div
              style={{
                display: "flex",
                gap: 8,
                flexWrap: "wrap",
                marginBottom: 8,
              }}
            >
              {palette.map((p, i) => (
                <span
                  key={`${p.rgb}-${i}`}
                  title={p.rgb}
                  style={{
                    display: "inline-block",
                    width: 16,
                    height: 16,
                    backgroundColor: p.rgb,
                    border: "1px solid #ccc",
                  }}
                />
              ))}
            </div>
          )}
          {palette.length === 0 ? (
            <div>未检测到颜色</div>
          ) : (
            <div style={{ display: "grid", gap: 8 }}>
              {colorOrder.map((selected, idx) => (
                <div
                  key={idx}
                  style={{
                    display: "flex",
                    gap: 8,
                    alignItems: "center",
                    flexWrap: "wrap",
                  }}
                >
                  <span style={{ width: 64 }}>第{idx + 1}个敌人</span>
                  <span
                    title={selected}
                    style={{
                      display: "inline-block",
                      width: 16,
                      height: 16,
                      backgroundColor: selected,
                      border: "1px solid #ccc",
                    }}
                  />
                  <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                    {palette.map((p, i) => (
                      <button
                        key={`${idx}-${p.rgb}-${i}`}
                        type="button"
                        onClick={() => {
                          const next = [...colorOrder];
                          next[idx] = p.rgb;
                          setColorOrder(next);
                        }}
                        style={{
                          width: 22,
                          height: 22,
                          backgroundColor: p.rgb,
                          border: selected === p.rgb ? "2px solid #106BA3" : "1px solid #ccc",
                          cursor: "pointer",
                        }}
                        aria-label={`选择颜色 ${p.rgb}`}
                        title={p.rgb}
                      />
                    ))}
                  </div>
                </div>
              ))}
            </div>
          )}
          <div
            style={{
              display: "flex",
              gap: 8,
              marginTop: 12,
              justifyContent: "flex-end",
            }}
          >
            <Button onClick={cancelMapping}>取消</Button>
            <Button intent="primary" onClick={confirmMapping}>
              确认
            </Button>
          </div>
        </DialogBody>
      </Dialog>
    </>
  );
};
