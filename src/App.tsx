import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Gamepad2,
  Layers,
  Maximize2,
  Minimize2,
  PanelLeftClose,
  PanelLeftOpen,
  ShieldCheck
} from 'lucide-react';
import { InputManager } from './core/InputManager';
import { SoundEngine } from './core/SoundEngine';
import { FAULT_SCENARIOS } from './data/faultScenarios';
import { DRONE_PARTS_LIST } from './data/partsCatalog';
import { TrainerStage } from './three/TrainerStage';
import { FlightSimulator } from './three/FlightSimulator';
import {
  AppTab,
  CalibrationConfig,
  DronePartId,
  FlightMode,
  InputMode,
  InspectionView,
  QualityPreset
} from './types/uav';
import { DiagnosticsHUD, TestLaunchStatus } from './ui/DiagnosticsHUD';
import { PreflightChecks, PreflightHUD } from './ui/PreflightHUD';
import { WorkbenchHUD } from './ui/WorkbenchHUD';

export function App() {
  const [tab, setTab] = useState<AppTab>('workbench');
  const [modelReady, setModelReady] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [panelsHidden, setPanelsHidden] = useState(false);

  // Workbench state
  const [explodeFactor, setExplodeFactor] = useState(0);
  const [xrayMode, setXrayMode] = useState(false);
  const [foldToggleSignal, setFoldToggleSignal] = useState(0);
  const [selectedPart, setSelectedPart] = useState<DronePartId | null>(null);
  const [removedParts, setRemovedParts] = useState<Set<DronePartId>>(new Set());
  const [inspectionView, setInspectionView] = useState<InspectionView>('iso');

  // Diagnostics state
  const [scenarioIdx, setScenarioIdx] = useState(0);
  const [motorTestActive, setMotorTestActive] = useState(false);
  const [repairedIds, setRepairedIds] = useState<Set<string>>(new Set());
  const [testLaunchStatus, setTestLaunchStatus] = useState<TestLaunchStatus>('idle');
  const [testLaunchSignal, setTestLaunchSignal] = useState(0);
  const [testLaunchResetSignal, setTestLaunchResetSignal] = useState(0);

  // Preflight & Input calibration state
  const [checks, setChecks] = useState<PreflightChecks>({
    propsTight: false,
    batteryLocked: false,
    antennaConnected: false,
    gyroCalibrated: false,
    weatherChecked: false
  });
  const [inputMode, setInputMode] = useState<InputMode>('auto');
  const [flightMode, setFlightMode] = useState<FlightMode>('angle');
  const [gamepadName, setGamepadName] = useState<string | null>(null);
  const [calibration, setCalibration] = useState<CalibrationConfig>({
    deadzone: 0.04,
    expo: 0.25,
    rates: 1.0,
    throttleMode: 'rc',
    invertThrottle: false,
    invertPitch: false
  });
  const [quality] = useState<QualityPreset>('auto');

  const switchTab = useCallback((nextTab: AppTab) => {
    setMotorTestActive(false);
    setSelectedPart(null);
    setTestLaunchStatus('idle');
    setTestLaunchResetSignal((n) => n + 1);
    if (nextTab === 'diagnostics') {
      setRemovedParts(new Set());
      setExplodeFactor(0.15);
    } else if (nextTab === 'preflight') {
      setExplodeFactor(0);
      setXrayMode(false);
      setRemovedParts(new Set());
    }
    setTab(nextTab);
  }, []);

  const soundRef = useRef<SoundEngine | null>(null);
  if (!soundRef.current) soundRef.current = new SoundEngine();

  const inputManager = useMemo(
    () =>
      new InputManager((connected, name) => {
        setGamepadName(connected ? name : null);
      }),
    []
  );

  useEffect(() => {
    return inputManager.attach();
  }, [inputManager]);

  useEffect(() => {
    inputManager.setPreferredMode(inputMode);
  }, [inputMode, inputManager]);

  useEffect(() => {
    inputManager.setCalibration(calibration);
  }, [calibration, inputManager]);

  // Workbench helpers
  const handleToggleRemovePart = useCallback((id: DronePartId) => {
    setRemovedParts((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);

  const handleAutoDisassembleStep = useCallback(() => {
    const ordered = [...DRONE_PARTS_LIST].sort((a, b) => a.disassemblyOrder - b.disassemblyOrder);
    const nextPart = ordered.find((p) => !removedParts.has(p.id));
    if (nextPart) {
      setSelectedPart(nextPart.id);
      setRemovedParts((prev) => new Set(prev).add(nextPart.id));
      if (explodeFactor < 0.35) setExplodeFactor(0.45);
    }
  }, [removedParts, explodeFactor]);

  const handleResetAssembly = useCallback(() => {
    setRemovedParts(new Set());
    setExplodeFactor(0);
    setXrayMode(false);
    setSelectedPart(null);
  }, []);

  // Active fault visual in Diagnostics
  const currentScenario = FAULT_SCENARIOS[scenarioIdx];
  const isCurrentScenarioFixed = repairedIds.has(currentScenario.id);
  const activeFault =
    tab === 'diagnostics' && !isCurrentScenarioFixed
      ? { partId: currentScenario.faultyPartId, visual: currentScenario.faultVisual }
      : null;

  const workbenchMotorTest: [number, number, number, number] =
    tab === 'diagnostics' && (motorTestActive || testLaunchStatus === 'running')
      ? isCurrentScenarioFixed
        ? [100, 100, 100, 100]
        : [
            currentScenario.motorTest.m1,
            currentScenario.motorTest.m2,
            currentScenario.motorTest.m3,
            currentScenario.motorTest.m4
          ]
      : [0, 0, 0, 0];

  // Interactive 3D walkaround: clicking parts in Preflight ticks matching checklist items
  const handleSelectPartInStage = useCallback(
    (id: DronePartId | null) => {
      setSelectedPart(id);
      if (tab === 'preflight' && id) {
        if (id.startsWith('prop_') || id.startsWith('arm_')) {
          setChecks((c) => ({ ...c, propsTight: true }));
        } else if (id === 'battery_lipo') {
          setChecks((c) => ({ ...c, batteryLocked: true }));
        } else if (id === 'rx_elrs' || id === 'vtx_module' || id === 'gps_module') {
          setChecks((c) => ({ ...c, antennaConnected: true }));
        } else if (id === 'flight_controller' || id === 'esc_4in1') {
          setChecks((c) => ({ ...c, gyroCalibrated: true }));
        }
      }
    },
    [tab]
  );

  const toggleFullscreen = useCallback(() => {
    const el = document.documentElement as HTMLElement & {
      webkitRequestFullscreen?: () => Promise<void> | void;
    };
    const doc = document as Document & {
      webkitFullscreenElement?: Element;
      webkitExitFullscreen?: () => Promise<void> | void;
    };
    if (!document.fullscreenElement && !doc.webkitFullscreenElement) {
      const req = el.requestFullscreen
        ? el.requestFullscreen({ navigationUI: 'hide' })
        : el.webkitRequestFullscreen?.();
      Promise.resolve(req).then(() => setIsFullscreen(true)).catch(() => {});
    } else {
      const exit = document.exitFullscreen
        ? document.exitFullscreen()
        : doc.webkitExitFullscreen?.();
      Promise.resolve(exit).then(() => setIsFullscreen(false)).catch(() => {});
    }
  }, []);

  return (
    <div className={`app-shell ${panelsHidden ? 'panels-hidden' : ''}`}>
      {/* Top Global Navigation */}
      <header className="top-nav">
        <div className="brand">
          <span className="brand-name">AERO<span>LAB</span></span>
          <span className="brand-sub">Тренажёр БПЛА</span>
          {tab !== 'flight' && !modelReady && <span className="badge badge-amber">Загрузка модели</span>}
        </div>

        <nav className="tab-bar" aria-label="Разделы тренажёра">
          <button
            className={`tab-btn ${tab === 'workbench' ? 'tab-btn-active' : ''}`}
            onClick={() => switchTab('workbench')}
          >
            <Layers size={16} aria-hidden="true" />
            <span>1. Устройство</span>
          </button>
          <button
            className={`tab-btn ${tab === 'diagnostics' ? 'tab-btn-active' : ''}`}
            onClick={() => switchTab('diagnostics')}
          >
            <AlertTriangle size={16} aria-hidden="true" />
            <span>2. Неисправности</span>
          </button>
          <button
            className={`tab-btn ${tab === 'preflight' ? 'tab-btn-active' : ''}`}
            onClick={() => switchTab('preflight')}
          >
            <ShieldCheck size={16} aria-hidden="true" />
            <span>3. Подготовка</span>
          </button>
          <button
            className={`tab-btn ${tab === 'flight' ? 'tab-btn-active' : ''}`}
            onClick={() => switchTab('flight')}
          >
            <Gamepad2 size={16} aria-hidden="true" />
            <span>Полёт</span>
          </button>
        </nav>

        <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
          <button
            className="icon-btn"
            onClick={() => setPanelsHidden((h) => !h)}
            title={panelsHidden ? 'Показать панели' : 'Скрыть панели'}
            aria-label={panelsHidden ? 'Показать панели' : 'Скрыть панели'}
          >
            {panelsHidden ? <PanelLeftOpen size={16} /> : <PanelLeftClose size={16} />}
          </button>
          <button className="icon-btn" onClick={toggleFullscreen} title="Полный экран" aria-label="Переключить полный экран">
            {isFullscreen ? <Minimize2 size={16} /> : <Maximize2 size={16} />}
          </button>
        </div>
      </header>

      {/* Main 3D Stage */}
      <main className="stage-container">
        {tab === 'flight' ? <FlightSimulator /> : <>
        <TrainerStage
          tab={tab}
          quality={quality}
          inspectionView={inspectionView}
          explodeFactor={explodeFactor}
          xrayMode={xrayMode}
          foldToggleSignal={foldToggleSignal}
          selectedPart={selectedPart}
          removedParts={removedParts}
          activeFault={activeFault}
          activeScenarioId={currentScenario.id}
          workbenchMotorTest={workbenchMotorTest}
          testLaunchSignal={testLaunchSignal}
          testLaunchWillFail={!isCurrentScenarioFixed}
          testLaunchResetSignal={testLaunchResetSignal}
          sound={soundRef.current}
          onSelectPart={handleSelectPartInStage}
          onTestLaunchFinish={(passed) => setTestLaunchStatus(passed ? 'passed' : 'failed')}
          onModelLoaded={() => setModelReady(true)}
        />

        {tab === 'workbench' && (
          <WorkbenchHUD
            explodeFactor={explodeFactor}
            xrayMode={xrayMode}
            selectedPart={selectedPart}
            removedParts={removedParts}
            onExplodeChange={setExplodeFactor}
            onToggleXray={() => setXrayMode((x) => !x)}
            onToggleFold={() => setFoldToggleSignal((n) => n + 1)}
            onSelectPart={setSelectedPart}
            onToggleRemovePart={handleToggleRemovePart}
            onResetAssembly={handleResetAssembly}
            onAutoDisassembleStep={handleAutoDisassembleStep}
            inspectionView={inspectionView}
            onInspectionViewChange={setInspectionView}
          />
        )}

        {tab === 'diagnostics' && (
          <DiagnosticsHUD
            scenarioIndex={scenarioIdx}
            selectedPart={selectedPart}
            motorTestActive={motorTestActive}
            repairedIds={repairedIds}
            testLaunchStatus={testLaunchStatus}
            onSelectScenario={(idx) => {
              setScenarioIdx(idx);
              setMotorTestActive(false);
              setSelectedPart(null);
              setTestLaunchStatus('idle');
              setTestLaunchResetSignal((n) => n + 1);
            }}
            onToggleMotorTest={() => {
              setTestLaunchStatus('idle');
              setTestLaunchResetSignal((n) => n + 1);
              setMotorTestActive((a) => !a);
            }}
            onToggleXray={() => setXrayMode((x) => !x)}
            xrayMode={xrayMode}
            onExplodeHint={() => {
              setXrayMode(true);
              setExplodeFactor((f) => (f > 0.3 ? 0 : 0.65));
            }}
            onTestLaunch={() => {
              setExplodeFactor(0);
              setMotorTestActive(false);
              setSelectedPart(null);
              setTestLaunchStatus('running');
              setTestLaunchSignal((n) => n + 1);
            }}
            onResetTestLaunch={() => {
              setTestLaunchStatus('idle');
              setTestLaunchResetSignal((n) => n + 1);
            }}
            onMarkRepaired={(id) => {
              setRepairedIds((prev) => new Set(prev).add(id));
              setTestLaunchStatus('idle');
              setTestLaunchResetSignal((n) => n + 1);
            }}
          />
        )}

        {tab === 'preflight' && (
          <PreflightHUD
            checks={checks}
            onToggleCheck={(key) => setChecks((c) => ({ ...c, [key]: !c[key] }))}
            onCompleteAll={() =>
              setChecks({
                propsTight: true,
                batteryLocked: true,
                antennaConnected: true,
                gyroCalibrated: true,
                weatherChecked: true
              })
            }
            onResetChecks={() =>
              setChecks({
                propsTight: false,
                batteryLocked: false,
                antennaConnected: false,
                gyroCalibrated: false,
                weatherChecked: false
              })
            }
            calibration={calibration}
            onUpdateCalibration={(patch) => setCalibration((c) => ({ ...c, ...patch }))}
            inputMode={inputMode}
            onChangeInputMode={setInputMode}
            gamepadName={gamepadName}
            flightMode={flightMode}
            onChangeFlightMode={setFlightMode}
            unresolvedFaultCount={FAULT_SCENARIOS.length - repairedIds.size}
            onGoToDiagnostics={() => switchTab('diagnostics')}
          />
        )}
        </>}
      </main>
    </div>
  );
}

export default App;
