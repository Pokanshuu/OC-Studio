'use client'

/**
 * 雷达图（只读展示）。
 *
 * 几何在 `lib/radar.ts`，静态站与海报也用同一份；这里只负责把坐标画成 SVG。
 * 颜色走设计令牌：网格用 `--oc-line`，数据用强调色板第一档（图表专用）。
 */
import { radarGeometry, type RadarDatum } from '@/lib/radar'

interface RadarChartProps {
  points: RadarDatum[]
  max: number
  /** 画布 viewBox 边长（不是 CSS 宽度） */
  size?: number
  color?: string
  /** 网格 / 轴线的颜色；海报深色底要换成浅色 */
  lineColor?: string
  lineOpacity?: number
  labelColor?: string
  /** 标签最大宽度（CSS）；海报里传 '100%' 让它跟着容器 */
  maxWidth?: number | string
  className?: string
}

export function RadarChart({
  points,
  max,
  size = 320,
  color = 'var(--oc-accent-1)',
  lineColor = 'var(--oc-line)',
  lineOpacity = 1,
  labelColor = 'var(--oc-ink-muted)',
  maxWidth = 320,
  className = '',
}: RadarChartProps) {
  const geometry = radarGeometry(points, max, size)
  const labelSize = Math.max(9, Math.round(size * 0.038))
  const label = points.map((point) => `${point.label} ${point.value ?? '未填'}`).join('、')

  return (
    <svg
      viewBox={`0 0 ${size} ${size}`}
      role="img"
      aria-label={`雷达图：${label}`}
      style={{ maxWidth }}
      className={`block h-auto w-full ${className}`}
    >
      <g>
        {geometry.gridRings.map((ring, index) => (
          <polygon
            key={`ring-${index}`}
            points={ring}
            fill="none"
            stroke={lineColor}
            strokeOpacity={lineOpacity}
            strokeWidth={1}
          />
        ))}
        {geometry.axes.map((axis, index) => (
          <line
            key={`spoke-${index}`}
            x1={geometry.centerX}
            y1={geometry.centerY}
            x2={axis.x}
            y2={axis.y}
            stroke={lineColor}
            strokeOpacity={lineOpacity}
            strokeWidth={1}
          />
        ))}
      </g>

      {geometry.valuePolygon !== null ? (
        <polygon
          points={geometry.valuePolygon}
          fill={color}
          fillOpacity={0.14}
          stroke={color}
          strokeWidth={1.5}
          strokeLinejoin="round"
        />
      ) : null}

      {geometry.axes.map((axis, index) =>
        axis.value === null ? null : (
          <circle key={`dot-${index}`} cx={axis.dataX} cy={axis.dataY} r={2.6} fill={color} />
        ),
      )}

      {geometry.axes.map((axis, index) => (
        <text
          key={`label-${index}`}
          x={axis.labelX}
          y={axis.labelY}
          textAnchor={axis.textAnchor}
          dominantBaseline="middle"
          fontSize={labelSize}
          fill={labelColor}
          fillOpacity={axis.value === null ? 0.55 : 0.9}
        >
          {axis.label}
        </text>
      ))}
    </svg>
  )
}
