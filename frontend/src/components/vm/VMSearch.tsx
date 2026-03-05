import { useState, useRef, useEffect } from 'react'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import {
  Search, Server, Cpu, HardDrive, MemoryStick,
  ChevronDown, CheckCircle, AlertCircle,
  Wifi, RefreshCw, X,
} from 'lucide-react'
import { clsx } from 'clsx'
import { endpointsApi, threadsApi } from '../../api/client'
import { SkeletonCard } from '../ui/Skeleton'
import type { Thread, VMInventory } from '../../types'

interface Props {
  thread: Thread
}

function powerBadge(state: string) {
  const s = state.toUpperCase()
  if (s === 'ON')  return (
    <span className="badge bg-emerald-100 text-emerald-700 text-[9px]">
      <span className="w-1 h-1 rounded-full bg-emerald-500 animate-pulse" />
      ON
    </span>
  )
  if (s === 'OFF') return (
    <span className="badge bg-red-100 text-red-700 text-[9px]">
      <span className="w-1 h-1 rounded-full bg-red-500" />
      OFF
    </span>
  )
  return <span className="badge bg-slate-100 text-slate-600 text-[9px]">{state}</span>
}

function VMCard({ vm, isSelected, onToggle }: {
  vm: VMInventory
  isSelected: boolean
  onToggle: () => void
}) {
  const isPoweredOn = vm.power_state.toUpperCase() === 'ON'
  const totalDisk   = vm.disks.reduce((sum, d) => sum + d.disk_size_gb, 0)

  return (
    <div
      onClick={onToggle}
      className={clsx(
        'relative w-full text-left p-3 rounded-2xl border transition-all duration-200 cursor-pointer select-none',
        isSelected
          ? 'border-primary-300 bg-primary-50 shadow-[0_0_0_3px_rgba(37,99,235,0.12)]'
          : isPoweredOn
            ? 'border-emerald-200/80 bg-white hover:border-emerald-300 hover:shadow-sm'
            : 'border-slate-200 bg-white hover:border-primary-200 hover:shadow-sm'
      )}
    >
      {/* Checkbox in top-right corner */}
      <div className="absolute top-2.5 right-2.5">
        <input
          type="checkbox"
          checked={isSelected}
          onChange={onToggle}
          className="w-3.5 h-3.5 rounded accent-blue-600 cursor-pointer"
          onClick={(e) => e.stopPropagation()}
        />
      </div>

      <div className="flex items-start justify-between gap-4 mb-2">
        <div className="min-w-0 flex-1 pr-5">
          <p className="text-xs font-bold text-slate-800 truncate">{vm.vm_name}</p>
          <p className="text-[10px] text-slate-400 truncate mt-0.5">
            {vm.project || 'No project'}
          </p>
        </div>
        <div className="flex items-center gap-1 shrink-0">
          {powerBadge(vm.power_state)}
        </div>
      </div>

      {/* Resource chips */}
      <div className="flex gap-1">
        <StatChip icon={<Cpu size={9} />}        label={`${vm.num_vcpus * vm.num_sockets}vCPU`} />
        <StatChip icon={<MemoryStick size={9} />} label={`${(vm.memory_mb / 1024).toFixed(0)}GB`} />
        <StatChip icon={<HardDrive size={9} />}   label={`${totalDisk.toFixed(0)}GB`} />
      </div>

      {/* IP address */}
      {vm.ip_addresses.length > 0 && (
        <div className="flex items-center gap-1 mt-1.5">
          <Wifi size={9} className="text-slate-300" />
          <span className="text-[10px] text-slate-400 font-mono">{vm.ip_addresses[0]}</span>
        </div>
      )}

      {/* Power-on glow indicator bar */}
      {isPoweredOn && !isSelected && (
        <div className="mt-2 h-0.5 w-full rounded-full overflow-hidden">
          <div className="h-full bg-emerald-400 power-on-ring" style={{ width: '100%', borderRadius: '99px' }} />
        </div>
      )}
    </div>
  )
}

function StatChip({ icon, label }: { icon: React.ReactNode; label: string }) {
  return (
    <div className="flex items-center gap-0.5 text-[10px] text-slate-500 bg-slate-100 rounded-lg px-1.5 py-0.5 font-medium">
      {icon}
      <span>{label}</span>
    </div>
  )
}

export default function VMSearch({ thread }: Props) {
  const qc = useQueryClient()
  const [search, setSearch]                     = useState('')
  const [selectedEndpoint, setSelectedEndpoint] = useState(thread.endpoint_id || '')
  const [selectedProject, setSelectedProject]   = useState(thread.project || '')

  // Initialize selectedVMs from thread's persisted multi-VM or single-VM data
  const [selectedVMs, setSelectedVMs] = useState<Map<string, string>>(() => {
    const map = new Map<string, string>()
    if (thread.vm_uuids?.length) {
      thread.vm_uuids.forEach(v => map.set(v.vm_uuid, v.vm_name))
    } else if (thread.vm_uuid && thread.vm_name) {
      map.set(thread.vm_uuid, thread.vm_name)
    }
    return map
  })

  const { data: endpoints = [] } = useQuery({
    queryKey: ['endpoints'],
    queryFn: endpointsApi.list,
  })

  // Fetch ALL VMs for the endpoint — project/search filtering is done client-side
  // so that changing the project or typing in search never causes a loading skeleton.
  // refetchInterval keeps power state in sync with the backend inventory.
  const { data: allVms = [], isLoading: loadingVMs, refetch } = useQuery({
    queryKey: ['endpoint-vms', selectedEndpoint],
    queryFn: () => endpointsApi.listVMs(selectedEndpoint),
    enabled: !!selectedEndpoint,
    refetchInterval: 30_000,   // refresh every 30s to reflect power state changes
    staleTime: 15_000,
  })

  // Client-side filtering — instant, no extra network calls
  const vms = allVms.filter(vm => {
    const matchesProject = !selectedProject || vm.project === selectedProject
    const matchesSearch  = !search || vm.vm_name.toLowerCase().includes(search.toLowerCase())
    return matchesProject && matchesSearch
  })

  const saveSelection = useMutation({
    mutationFn: (nextVMs: Map<string, string>) => {
      const vmUuids = Array.from(nextVMs.entries()).map(([vm_uuid, vm_name]) => ({ vm_uuid, vm_name }))
      const first = vmUuids[0]
      return threadsApi.update(thread.id, {
        vm_uuids:    vmUuids,
        vm_uuid:     first?.vm_uuid,
        vm_name:     first?.vm_name,
        endpoint_id: selectedEndpoint,
        project:     selectedProject || undefined,
        title:       vmUuids.length === 0
                       ? thread.title
                       : vmUuids.length === 1
                         ? `${first.vm_name} — Operations`
                         : `${vmUuids.length} VMs — Operations`,
      })
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['threads'] })
      qc.invalidateQueries({ queryKey: ['thread', thread.id] })
    },
  })

  // Track whether this is the initial render so we don't auto-save on mount
  const isFirstRender = useRef(true)

  // Auto-save whenever the selection changes (after initial mount)
  useEffect(() => {
    if (isFirstRender.current) {
      isFirstRender.current = false
      return
    }
    if (!selectedEndpoint) return
    saveSelection.mutate(selectedVMs)
  }, [selectedVMs]) // eslint-disable-line react-hooks/exhaustive-deps

  function toggleVM(vm: VMInventory) {
    setSelectedVMs(prev => {
      const next = new Map(prev)
      if (next.has(vm.vm_uuid)) {
        next.delete(vm.vm_uuid)
      } else {
        next.set(vm.vm_uuid, vm.vm_name)
      }
      return next
    })
  }

  function clearAll() {
    setSelectedVMs(new Map())
  }

  // Projects always derived from full VM list so the dropdown stays stable after filtering
  const projects = [...new Set(allVms.map(v => v.project).filter(Boolean))] as string[]
  const poweredOn = vms.filter(v => v.power_state.toUpperCase() === 'ON').length

  return (
    <div className="flex flex-col h-full bg-surface-50">
      {/* ── Header ── */}
      <div className="px-3 py-3 border-b border-slate-200/80 bg-white">
        <div className="flex items-center justify-between mb-2.5">
          <p className="text-xs font-bold text-slate-700">VM Search</p>
          <div className="flex items-center gap-1.5">
            {saveSelection.isPending && (
              <span className="text-[10px] text-slate-400 animate-pulse">Saving…</span>
            )}
            <button
              onClick={() => refetch()}
              className="w-6 h-6 rounded-lg flex items-center justify-center text-slate-400 hover:text-primary-600 hover:bg-primary-50 transition-all"
              title="Refresh"
            >
              <RefreshCw size={11} />
            </button>
          </div>
        </div>

        {/* Endpoint selector */}
        <div className="relative mb-2">
          <select
            value={selectedEndpoint}
            onChange={(e) => { setSelectedEndpoint(e.target.value); setSelectedProject('') }}
            className="w-full text-xs px-2.5 py-2 border border-slate-200 rounded-xl bg-white text-slate-700 appearance-none focus:outline-none focus:ring-2 focus:ring-primary-400/20 focus:border-primary-400 transition-all cursor-pointer"
          >
            <option value="">Select Endpoint</option>
            {endpoints.map(ep => <option key={ep.id} value={ep.id}>{ep.name}</option>)}
          </select>
          <ChevronDown size={11} className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none" />
        </div>

        {/* Project filter */}
        {projects.length > 0 && (
          <div className="relative mb-2">
            <select
              value={selectedProject}
              onChange={(e) => setSelectedProject(e.target.value)}
              className="w-full text-xs px-2.5 py-2 border border-slate-200 rounded-xl bg-white text-slate-700 appearance-none focus:outline-none focus:ring-2 focus:ring-primary-400/20 focus:border-primary-400 transition-all cursor-pointer"
            >
              <option value="">All Projects</option>
              {projects.map(p => <option key={p} value={p}>{p}</option>)}
            </select>
            <ChevronDown size={11} className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none" />
          </div>
        )}

        {/* Search */}
        <div className="relative">
          <Search size={11} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400" />
          <input
            type="text"
            placeholder="Search VMs…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="w-full text-xs pl-7 pr-2.5 py-2 border border-slate-200 rounded-xl bg-white focus:outline-none focus:ring-2 focus:ring-primary-400/20 focus:border-primary-400 transition-all"
          />
        </div>

        {/* Power-on count badge */}
        {vms.length > 0 && (
          <div className="flex items-center justify-between mt-2 px-0.5">
            <span className="text-[10px] text-slate-400">{vms.length} VMs found</span>
            {poweredOn > 0 && (
              <span className="flex items-center gap-1 text-[10px] text-emerald-700 font-semibold">
                <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse" />
                {poweredOn} powered on
              </span>
            )}
          </div>
        )}
      </div>

      {/* ── VM List ── */}
      <div className="flex-1 overflow-y-auto p-2 space-y-1.5">
        {!selectedEndpoint ? (
          <div className="text-center py-10">
            <div className="w-10 h-10 rounded-2xl bg-slate-100 flex items-center justify-center mx-auto mb-2">
              <Server size={16} className="text-slate-300" />
            </div>
            <p className="text-xs text-slate-400">Select an endpoint</p>
          </div>
        ) : loadingVMs ? (
          <div className="space-y-1.5">
            {[0, 1, 2].map(i => <SkeletonCard key={i} />)}
          </div>
        ) : vms.length === 0 ? (
          <div className="text-center py-10">
            <div className="w-10 h-10 rounded-2xl bg-slate-100 flex items-center justify-center mx-auto mb-2">
              <AlertCircle size={16} className="text-slate-300" />
            </div>
            <p className="text-xs text-slate-400">
              {search ? 'No VMs match your search' : 'No VMs found. Try syncing.'}
            </p>
          </div>
        ) : (
          vms.map((vm) => (
            <VMCard
              key={vm.id}
              vm={vm}
              isSelected={selectedVMs.has(vm.vm_uuid)}
              onToggle={() => toggleVM(vm)}
            />
          ))
        )}
      </div>

      {/* ── Active VM footer ── */}
      {selectedVMs.size > 0 && (
        <div className="px-3 py-2.5 border-t border-primary-100 bg-primary-50 flex items-center justify-between">
          <p className="text-[10px] text-primary-700 font-bold flex items-center gap-1.5">
            <CheckCircle size={11} />
            {selectedVMs.size === 1
              ? `Active: ${[...selectedVMs.values()][0]}`
              : `${selectedVMs.size} VMs selected`}
          </p>
          <button
            onClick={clearAll}
            className="text-[10px] text-primary-400 hover:text-primary-700 transition-colors flex items-center gap-0.5"
            title="Clear selection"
          >
            <X size={10} /> Clear
          </button>
        </div>
      )}
    </div>
  )
}
