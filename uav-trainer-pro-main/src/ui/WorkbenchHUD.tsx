import React from 'react';
import { Eye, Layers, RotateCcw, Wrench, CheckCircle2, Trash2, ArrowLeft, Minimize2, Camera, Box, ArrowUp, ArrowDown, ArrowLeft as LeftIcon, ArrowRight } from 'lucide-react';
import { DRONE_PARTS_CATALOG, DRONE_PARTS_LIST } from '../data/partsCatalog';
import { DronePartId, InspectionView } from '../types/uav';

interface WorkbenchHUDProps {
  explodeFactor: number;
  xrayMode: boolean;
  selectedPart: DronePartId | null;
  removedParts: Set<DronePartId>;
  onExplodeChange: (val: number) => void;
  onToggleXray: () => void;
  onToggleFold: () => void;
  onSelectPart: (id: DronePartId | null) => void;
  onToggleRemovePart: (id: DronePartId) => void;
  onResetAssembly: () => void;
  onAutoDisassembleStep: () => void;
  inspectionView: InspectionView;
  onInspectionViewChange: (view: InspectionView) => void;
}

export const WorkbenchHUD: React.FC<WorkbenchHUDProps> = ({
  explodeFactor,
  xrayMode,
  selectedPart,
  removedParts,
  onExplodeChange,
  onToggleXray,
  onToggleFold,
  onSelectPart,
  onToggleRemovePart,
  onResetAssembly,
  onAutoDisassembleStep,
  inspectionView,
  onInspectionViewChange
}) => {
  const partSpec = selectedPart ? DRONE_PARTS_CATALOG[selectedPart] : null;
  const totalParts = DRONE_PARTS_LIST.length;
  const removedCount = removedParts.size;

  return (
    <div className="hud-overlay pointer-events-none">
      {/* Left Panel: Assembly controls & parts list */}
      <aside className="hud-panel hud-left pointer-events-auto">
        <div className="panel-header">
          <div className="panel-title">
            <Layers size={18} />
            <span>Устройство и разборка БПЛА</span>
          </div>
          <span className="badge badge-cyan">
            Снято: {removedCount}/{totalParts}
          </span>
        </div>

        <div className="inspection-views" aria-label="Ракурсы осмотра">
          <div className="control-row"><label>Ракурс осмотра</label><span className="mono">3D</span></div>
          <div className="inspection-view-grid">
            {([
              ['iso', 'Общий', <Box size={13} />], ['front', 'Спереди', <ArrowUp size={13} />],
              ['rear', 'Сзади', <ArrowDown size={13} />], ['left', 'Левый борт', <LeftIcon size={13} />],
              ['right', 'Правый борт', <ArrowRight size={13} />], ['top', 'Сверху', <Layers size={13} />],
              ['camera', 'Камера', <Camera size={13} />]
            ] as [InspectionView, string, React.ReactNode][]).map(([view, label, icon]) => (
              <button key={view} className={`btn btn-sm ${inspectionView === view ? 'btn-active' : ''}`} onClick={() => onInspectionViewChange(view)}>{icon}<span>{label}</span></button>
            ))}
          </div>
        </div>

        <div className="control-block">
          <div className="control-row">
            <label>Взрыв-схема (Exploded View)</label>
            <span className="mono">{Math.round(explodeFactor * 100)}%</span>
          </div>
          <input
            type="range"
            min={0}
            max={1}
            step={0.01}
            value={explodeFactor}
            onChange={(e) => onExplodeChange(parseFloat(e.target.value))}
          />
        </div>

        <div className="btn-grid-2">
          <button
            className={`btn ${xrayMode ? 'btn-active' : ''}`}
            onClick={onToggleXray}
          >
            <Eye size={15} />
            <span>Рентген корпуса</span>
          </button>
          <button className="btn" onClick={onAutoDisassembleStep}>
            <Wrench size={15} />
            <span>Разобрать шаг</span>
          </button>
          <button className="btn" onClick={onToggleFold}>
            <Minimize2 size={15} />
            <span>Сложить/Разложить</span>
          </button>
          <button className="btn btn-ghost" onClick={onResetAssembly}>
            <RotateCcw size={15} />
            <span>Собрать всё</span>
          </button>
        </div>

        <div className="parts-scroll">
          {DRONE_PARTS_LIST.map((part) => {
            const isRemoved = removedParts.has(part.id);
            const isSel = selectedPart === part.id;
            return (
              <div
                key={part.id}
                className={`part-item ${isSel ? 'part-item-selected' : ''} ${isRemoved ? 'part-item-removed' : ''}`}
                onClick={() => onSelectPart(part.id)}
              >
                <div className="part-item-meta">
                  <span className="part-cat">{part.categoryLabel}</span>
                  <span className="part-name">{part.name}</span>
                </div>
                <button
                  className="icon-mini-btn"
                  title={isRemoved ? 'Установить деталь' : 'Снять деталь'}
                  onClick={(e) => {
                    e.stopPropagation();
                    onToggleRemovePart(part.id);
                  }}
                >
                  {isRemoved ? <CheckCircle2 size={15} color="#22c55e" /> : <Trash2 size={15} />}
                </button>
              </div>
            );
          })}
        </div>
      </aside>

      {/* Right Panel: Selected Part Engineering Card */}
      <aside className="hud-panel hud-right pointer-events-auto">
        {partSpec ? (
          <>
            <button className="btn btn-ghost btn-sm" onClick={() => onSelectPart(null)}>
              <ArrowLeft size={14} />
              <span>Вернуть деталь и общий вид</span>
            </button>
            <div className="panel-header">
              <div>
                <div className="part-cat">{partSpec.categoryLabel}</div>
                <h3 className="part-card-title">{partSpec.name}</h3>
              </div>
            </div>
            <p className="part-summary">{partSpec.summary}</p>

            <div className="spec-section">
              <h4>Характеристики</h4>
              <ul>
                {partSpec.specs.map((s, i) => (
                  <li key={i}>{s}</li>
                ))}
              </ul>
            </div>

            <div className="spec-section">
              <h4>Типичные неисправности</h4>
              <ul className="warn-list">
                {partSpec.commonFaults.map((f, i) => (
                  <li key={i}>{f}</li>
                ))}
              </ul>
            </div>

            <div className="impact-box">
              <b>Влияние на полёт:</b> {partSpec.flightImpact}
            </div>

            <button
              className={`btn btn-full ${removedParts.has(partSpec.id) ? 'btn-success' : 'btn-danger'}`}
              onClick={() => onToggleRemovePart(partSpec.id)}
            >
              {removedParts.has(partSpec.id) ? 'Установить узел на место' : 'Демонтировать узел'}
            </button>
          </>
        ) : (
          <div className="empty-card">
            <Wrench size={28} className="muted-icon" />
            <h3>Нажмите на любой узел 3D-дрона</h3>
            <p>
              Вращайте камеру, двигайте ползунок <b>«Взрыв-схема»</b> или включите{' '}
              <b>«Рентген корпуса»</b>, чтобы заглянуть внутрь: там находятся LiPo АКБ, полётный
              контроллер, ESC 4-in-1, GPS, камера, ELRS-приёмник и VTX.
            </p>
          </div>
        )}
      </aside>
    </div>
  );
};
