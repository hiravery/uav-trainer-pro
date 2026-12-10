import React from 'react';
import { CheckCircle2, CheckSquare, Gamepad2, RotateCcw, ShieldCheck, Sliders, Square } from 'lucide-react';
import { CalibrationConfig, FlightMode, InputMode } from '../types/uav';

export interface PreflightChecks {
  propsTight: boolean;
  batteryLocked: boolean;
  antennaConnected: boolean;
  gyroCalibrated: boolean;
  weatherChecked: boolean;
}

interface PreflightHUDProps {
  checks: PreflightChecks;
  onToggleCheck: (key: keyof PreflightChecks) => void;
  onCompleteAll: () => void;
  onResetChecks: () => void;
  calibration: CalibrationConfig;
  onUpdateCalibration: (patch: Partial<CalibrationConfig>) => void;
  inputMode: InputMode;
  onChangeInputMode: (m: InputMode) => void;
  gamepadName: string | null;
  flightMode: FlightMode;
  onChangeFlightMode: (m: FlightMode) => void;
  unresolvedFaultCount: number;
  onGoToDiagnostics: () => void;
}

const CHECK_ITEMS: { key: keyof PreflightChecks; title: string; hint: string }[] = [
  {
    key: 'propsTight',
    title: 'Пропеллеры CW/CCW и затяжка гаек M5',
    hint: 'Проверьте отсутствие сколов и правильное направление вращения.'
  },
  {
    key: 'batteryLocked',
    title: 'LiPo 4S (16.8 В) закреплён, XT60 защёлкнут',
    hint: 'Ремень затянут, балансировочный разъём не попадает в винты.'
  },
  {
    key: 'antennaConnected',
    title: 'Антенны ELRS и VTX 5.8 ГГц подключены',
    hint: 'Включение VTX без антенны мгновенно сжигает передатчик.'
  },
  {
    key: 'gyroCalibrated',
    title: 'Калибровка гироскопа на ровной площадке',
    hint: 'Дрон стоит неподвижно на горизонтальной поверхности.'
  },
  {
    key: 'weatherChecked',
    title: 'Оценка ветра, зоны ЛЭП и спутников GPS (16 шт.)',
    hint: 'В городской застройке между высотками возможен сдвиг ветра.'
  }
];

export const PreflightHUD: React.FC<PreflightHUDProps> = ({
  checks,
  onToggleCheck,
  onCompleteAll,
  onResetChecks,
  calibration,
  onUpdateCalibration,
  inputMode,
  onChangeInputMode,
  gamepadName,
  flightMode,
  onChangeFlightMode,
  unresolvedFaultCount,
  onGoToDiagnostics
}) => {
  const doneCount = Object.values(checks).filter(Boolean).length;
  const allReady = doneCount === CHECK_ITEMS.length;

  return (
    <div className="hud-overlay pointer-events-none">
      {/* Left Panel: Preflight Walkaround Checklist */}
      <aside className="hud-panel hud-left pointer-events-auto">
        <div className="panel-header">
          <div className="panel-title">
            <ShieldCheck size={18} color="#22c55e" />
            <span>Предполётная подготовка</span>
          </div>
          <span className={`badge ${allReady ? 'badge-green' : 'badge-amber'}`}>
            {doneCount}/{CHECK_ITEMS.length}
          </span>
        </div>

        <p className="part-summary">
          Осмотрите 3D-дрон (кликайте по узлам или вращайте модель) и подтвердите все пункты перед армированием двигателей.
        </p>

        <div className="checklist-list">
          {CHECK_ITEMS.map((item) => {
            const ok = checks[item.key];
            return (
              <div
                key={item.key}
                className={`check-item ${ok ? 'check-item-done' : ''}`}
                onClick={() => onToggleCheck(item.key)}
              >
                {ok ? <CheckSquare size={18} color="#22c55e" /> : <Square size={18} />}
                <div>
                  <div className="check-title">{item.title}</div>
                  <div className="check-hint">{item.hint}</div>
                </div>
              </div>
            );
          })}
        </div>

        <div className="btn-grid-2">
          <button className="btn btn-ghost" onClick={onCompleteAll}>
            Автопроверка
          </button>
          <button className="btn btn-ghost" onClick={onResetChecks}>
            <RotateCcw size={14} />
            <span>Сбросить</span>
          </button>
        </div>

        {unresolvedFaultCount > 0 && (
          <div className="feedback-box feedback-err">
            <p>
              <b>В лаборатории остаётся нерешённых дел: {unresolvedFaultCount}</b>
            </p>
            <small>Рекомендуется завершить ремонт всех узлов перед допуском.</small>
            <button
              className="btn btn-amber btn-sm btn-full"
              style={{ marginTop: 6 }}
              onClick={onGoToDiagnostics}
            >
              Перейти в диагностику
            </button>
          </div>
        )}
      </aside>

      {/* Right Panel: Controller & Flight Mode Calibration */}
      <aside className="hud-panel hud-right pointer-events-auto">
        <div className="panel-header">
          <div className="panel-title">
            <Sliders size={18} color="#38bdf8" />
            <span>Настройка пульта и БПЛА</span>
          </div>
        </div>

        <div className="spec-section">
          <h4>Источник управления (Mode 2)</h4>
          <div className="btn-grid-2">
            {(
              [
                ['auto', 'Авто'],
                ['gamepad', 'Пульт / Геймпад'],
                ['touch', 'Тач-стики'],
                ['keyboard', 'Клавиатура ПК']
              ] as [InputMode, string][]
            ).map(([m, label]) => (
              <button
                key={m}
                className={`btn ${inputMode === m ? 'btn-active' : ''}`}
                onClick={() => onChangeInputMode(m)}
              >
                {label}
              </button>
            ))}
          </div>
          <div className="gamepad-status">
            <Gamepad2 size={15} />
            <span>
              {gamepadName ? `Подключён: ${gamepadName}` : 'USB/BT пульт не обнаружен (нажмите кнопку на пульте)'}
            </span>
          </div>
        </div>

        <div className="spec-section">
          <h4>Режим стабилизации БПЛА</h4>
          <div className="btn-grid-2">
            <button
              className={`btn ${flightMode === 'angle' ? 'btn-active' : ''}`}
              onClick={() => onChangeFlightMode('angle')}
            >
              GPS / Angle (Новичок)
            </button>
            <button
              className={`btn ${flightMode === 'acro' ? 'btn-active' : ''}`}
              onClick={() => onChangeFlightMode('acro')}
            >
              Acro / Manual (Профи)
            </button>
          </div>
        </div>

        <div className="control-block">
          <div className="control-row">
            <label>Мёртвая зона стика (Deadzone)</label>
            <span className="mono">{Math.round(calibration.deadzone * 100)}%</span>
          </div>
          <input
            type="range"
            min={0}
            max={0.15}
            step={0.01}
            value={calibration.deadzone}
            onChange={(e) => onUpdateCalibration({ deadzone: parseFloat(e.target.value) })}
          />

          <div className="control-row">
            <label>Экспонента (плавность в центре)</label>
            <span className="mono">{Math.round(calibration.expo * 100)}%</span>
          </div>
          <input
            type="range"
            min={0}
            max={0.6}
            step={0.05}
            value={calibration.expo}
            onChange={(e) => onUpdateCalibration({ expo: parseFloat(e.target.value) })}
          />

          <div className="control-row">
            <label>Режим газа на пульте</label>
            <select
              className="select-input"
              value={calibration.throttleMode}
              onChange={(e) =>
                onUpdateCalibration({ throttleMode: e.target.value as 'rc' | 'gamepad' })
              }
            >
              <option value="rc">FPV-пульт (фиксированный газ)</option>
              <option value="gamepad">Геймпад (пружинный центр / RT-LT)</option>
            </select>
          </div>
        </div>

        <div className={`feedback-box ${allReady && unresolvedFaultCount === 0 ? 'feedback-ok' : ''}`}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 4 }}>
            <CheckCircle2
              size={16}
              color={allReady && unresolvedFaultCount === 0 ? '#22c55e' : '#f59e0b'}
            />
            <b>
              {allReady && unresolvedFaultCount === 0
                ? 'Допуск получен — борт готов!'
                : allReady
                  ? 'Чек-лист пройден (остались дела в диагностике)'
                  : `Подтвердите осмотр (${doneCount}/${CHECK_ITEMS.length})`}
            </b>
          </div>
          <small>
            {allReady && unresolvedFaultCount === 0
              ? 'Все предполётные пункты подтверждены, неисправности устранены, параметры пульта откалиброваны.'
              : 'Завершите все пункты чек-листа и проверьте неисправности во вкладке «2. Неисправности».'}
          </small>
        </div>
      </aside>
    </div>
  );
};
