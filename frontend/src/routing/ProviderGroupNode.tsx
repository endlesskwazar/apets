import type { NodeProps } from '@xyflow/react'

import type { ProviderGroupNodeType } from './types'

export function ProviderGroupNode({ data }: NodeProps<ProviderGroupNodeType>) {
  return (
    <div
      className="provider-group-node"
      style={{ width: data.width, height: data.height }}
    >
      <div className="provider-group-head">
        <span
          className="dot"
          style={{ background: data.provider.color }}
        />
        <span className="provider-group-name">{data.provider.name}</span>
        <span className="provider-group-count">{data.count}</span>
      </div>
    </div>
  )
}
