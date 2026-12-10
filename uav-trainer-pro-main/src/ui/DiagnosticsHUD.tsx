import React, { useState } from 'react';
import { Activity, AlertTriangle, CheckCircle2, Gauge, Play, RotateCcw, Wrench, Zap } from 'lucide-react';
import { FAULT_SCENARIOS } from '../data/faultScenarios';
import { DRONE_PARTS_CATALOG } from '../data/partsCatalog';
import { DronePartId, FaultScenario } from '../types/uav';

export type TestLaunchStatus = 'idle' | 'running' | 'failed' | 'passed';

interface DiagnosticsHUDProps {
  scenarioIndex: number;
  selectedPart: DronePartId | null;
  motorTestActive: boolean;
  repairedIds: Set<string>;
  testLaunchStatus: TestLaunchStatus;
  onSelectScenario: (idx: number) => void;
  onToggleMotorTest: () => void;
  onToggleXray: () => void;
  xrayMode: boolean;
  onExplodeHint: () => void;
  onTestLaunch: () => void;
  onResetTestLaunch: () => void;
  onMarkRepaired: (scenarioId: string) => void;
}

export const DiagnosticsHUD: React.FC<DiagnosticsHUDProps> = ({
  scenarioIndex,
  selectedPart,
  motorTestActive,
  repairedIds,
  testLaunchStatus,
  onSelectScenario,
  onToggleMotorTest,
  onToggleXray,
  xrayMode,
  onExplodeHint,
  onTestLaunch,
  onResetTestLaunch,
  onMarkRepaired
}) => {
  const scenario: FaultScenario = FAULT_SCENARIOS[scenarioIndex];
  const isFixed = repairedIds.has(scenario.id);
  const [chosenOption, setChosenOption] = useState<string | null>(null);
  const [showMultimeter, setShowMultimeter] = useState(false);

  const handleSelectScenario = (idx: number) => {
    setChosenOption(null);
    setShowMultimeter(false);
    onSelectScenario(idx);
  };

  const selectedFeedback = scenario.repairOptions.find((o) => o.id === chosenOption);
  const clickedFaultyPart = selectedPart === scenario.faultyPartId;
  const firstUnsolvedIdx = FAULT_SCENARIOS.findIndex((s) => !repairedIds.has(s.id));
  const allSolved = firstUnsolvedIdx === -1;

  return (
    <div className="hud-overlay pointer-events-none">
      {/* Left Panel: Case selector & tools */}
      <aside className="hud-panel hud-left pointer-events-auto">
        <div className="panel-header">
          <div className="panel-title">
            <AlertTriangle size={18} color="#f59e0b" />
            <span>Лаборатория неисправностей</span>
          </div>
          <span className="badge badge-green">
            Решено: {repairedIds.size}/{FAULT_SCENARIOS.length}
          </span>
        </div>

        <div className="scenario-list">
          {FAULT_SCENARIOS.map((sc, idx) => {
            const done = repairedIds.has(sc.id);
            return (
              <button
                key={sc.id}
                className={`scenario-btn ${idx === scenarioIndex ? 'scenario-btn-active' : ''}`}
                onClick={() => handleSelectScenario(idx)}
              >
                <span className="scenario-num">#{idx + 1}</span>
                <span className="scenario-name">{sc.title.replace(/^Дело №\d+:\s*/, '')}</span>
                {done && <CheckCircle2 size={14} color="#22c55e" />}
              </button>
            );
          })}
        </div>

        <div className="tool-section">
          <h4>Инструменты диагностики</h4>
          <div className="btn-grid-2">
            <button className={`btn ${xrayMode ? 'btn-active' : ''}`} onClick={onToggleXray}>
              <Wrench size={14} />
              <span>Вскрыть корпус</span>
            </button>
            <button className="btn" onClick={onExplodeHint}>
              <Zap size={14} />
              <span>Разнести узлы</span>
            </button>
            <button
              className={`btn ${showMultimeter ? 'btn-active' : ''}`}
              onClick={() => setShowMultimeter((s) => !s)}
            >
              <Activity size={14} />
              <span>Мультиметр</span>
            </button>
            <button
              className={`btn ${motorTestActive ? 'btn-danger' : ''}`}
              disabled={testLaunchStatus === 'running'}
              onClick={onToggleMotorTest}
            >
              <Gauge size={14} />
              <span>{motorTestActive ? 'Стоп моторов' : 'Тест M1–M4'}</span>
            </button>
          </div>

          <button
            className={`btn btn-full ${
              testLaunchStatus === 'running'
                ? 'btn-amber'
                : testLaunchStatus === 'failed'
                  ? 'btn-danger'
                  : 'btn-active'
            }`}
            style={{ marginTop: 6 }}
            disabled={testLaunchStatus === 'running'}
            onClick={onTestLaunch}
          >
            <Play size={15} />
            <span>
              {testLaunchStatus === 'running' ? 'Запуск моторов...' : 'ТЕСТ ЗАПУСК'}
            </span>
          </button>

          {testLaunchStatus === 'failed' && (
            <div className="feedback-box feedback-err" style={{ marginTop: 6 }}>
              <p>
                <b>Ошибка запуска! Дрон не смог взлететь и упал на землю.</b>
              </p>
              <small>Проверь все узлы ещё раз и устрани неисправность перед повторным стартом.</small>
              <button
                className="btn btn-ghost btn-sm btn-full"
                style={{ marginTop: 6 }}
                onClick={onResetTestLaunch}
              >
                <RotateCcw size={13} /> Вернуть дрон на стенд
              </button>
            </div>
          )}

          {testLaunchStatus === 'passed' && allSolved && (
            <div className="feedback-box feedback-ok" style={{ marginTop: 6 }}>
              <p>
                <b>ПОЛНАЯ ПРОВЕРКА ПРОЙДЕНА (8/8)!</b>
              </p>
              <small>Все 4 мотора, электроника и стабилизация полностью исправны.</small>
            </div>
          )}

          {testLaunchStatus === 'passed' && !allSolved && (
            <div className="feedback-box" style={{ marginTop: 6, background: 'rgba(245,158,11,0.14)', border: '1px solid rgba(245,158,11,0.5)' }}>
              <p>
                <b>Тест по Делу №{scenarioIndex + 1} пройден, но дрон ещё не полностью исправен!</b>
              </p>
              <small>
                Осталось нерешённых дел: {FAULT_SCENARIOS.length - repairedIds.size} (например, #
                {firstUnsolvedIdx + 1}: {FAULT_SCENARIOS[firstUnsolvedIdx].title.replace(/^Дело №\d+:\s*/, '')}).
              </small>
              <button
                className="btn btn-amber btn-sm btn-full"
                style={{ marginTop: 6 }}
                onClick={() => handleSelectScenario(firstUnsolvedIdx)}
              >
                Перейти к нерешённому делу #{firstUnsolvedIdx + 1}
              </button>
            </div>
          )}
        </div>

        {showMultimeter && (
          <div className="meter-box">
            <div className="meter-row">
              <span>АКБ:</span>
              <b className="mono">{isFixed ? '16.4 В (норма)' : scenario.multimeter.batteryVoltage}</b>
            </div>
            <div className="meter-row">
              <span>ESC:</span>
              <b className="mono">{isFixed ? 'Норма' : scenario.multimeter.escResistance}</b>
            </div>
            <div className="meter-row">
              <span>Линия 5V:</span>
              <b className="mono">{scenario.multimeter.bec5v}</b>
            </div>
            <p className="meter-note">{scenario.multimeter.notes}</p>
          </div>
        )}
      </aside>

      {/* Right Panel: Telemetry + Repair decision */}
      <aside className="hud-panel hud-right pointer-events-auto">
        <div className="panel-header">
          <div>
            <span className="badge badge-amber">{scenario.difficulty}</span>
            <h3 className="part-card-title">{scenario.title}</h3>
          </div>
        </div>

        <p className="part-summary">{scenario.symptom}</p>
        <div className="quote-box">{scenario.pilotReport}</div>

        {/* Motor bench readout */}
        <div className="motor-bench">
          <div className="control-row">
            <span>Стенд оборотов M1–M4</span>
            <span className="mono">
              Вибрация: {isFixed ? '0.25' : scenario.motorTest.vibrationG} G
            </span>
          </div>
          {scenario.id === 'fc_gyro_fault' && (
            <div className="control-row" style={{ color: isFixed ? '#86efac' : '#fca5a5' }}>
              <span>Горизонт FC (IMU):</span>
              <b className="mono">{isFixed ? '0.0° (норма)' : '+12.0° крен (увод влево!)'}</b>
            </div>
          )}
          <div className="motor-bars">
            {[
              { label: 'M1 (RR)', val: isFixed ? 100 : scenario.motorTest.m1 },
              { label: 'M2 (FR)', val: isFixed ? 100 : scenario.motorTest.m2 },
              { label: 'M3 (RL)', val: isFixed ? 100 : scenario.motorTest.m3 },
              { label: 'M4 (FL)', val: isFixed ? 100 : scenario.motorTest.m4 }
            ].map((m) => (
              <div key={m.label} className="motor-bar-item">
                <span>{m.label}</span>
                <div className="bar-track">
                  <div
                    className="bar-fill"
                    style={{
                      width: `${m.val}%`,
                      background: m.val < 60 ? '#ef4444' : '#38bdf8'
                    }}
                  />
                </div>
                <b className="mono">{m.val}%</b>
              </div>
            ))}
          </div>
        </div>

        {selectedPart && (
          <div className={`inspect-banner ${clickedFaultyPart ? 'inspect-ok' : ''}`}>
            Осмотрен узел: <b>{DRONE_PARTS_CATALOG[selectedPart].name}</b>{' '}
            {clickedFaultyPart && !isFixed && '— ОБНАРУЖЕН ДЕФЕКТ!'}
          </div>
        )}

        <div className="repair-options">
          <h4>Выберите действие для ремонта:</h4>
          {scenario.repairOptions.map((opt) => (
            <button
              key={opt.id}
              className={`repair-btn ${
                chosenOption === opt.id
                  ? opt.isCorrect
                    ? 'repair-correct'
                    : 'repair-wrong'
                  : ''
              }`}
              onClick={() => {
                setChosenOption(opt.id);
                if (opt.isCorrect) {
                  onMarkRepaired(scenario.id);
                }
              }}
            >
              {opt.label}
            </button>
          ))}
        </div>

        {(selectedFeedback || isFixed) && (
          <div
            className={`feedback-box ${
              selectedFeedback?.isCorrect || isFixed ? 'feedback-ok' : 'feedback-err'
            }`}
          >
            <p>{selectedFeedback ? selectedFeedback.feedback : 'Неисправность устранена!'}</p>
            {(selectedFeedback?.isCorrect || isFixed) && (
              <small>{scenario.explanation}</small>
            )}
          </div>
        )}
      </aside>
    </div>
  );
};
