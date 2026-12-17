<template>
  <section class="mstp-calculator glass-card" aria-labelledby="mstp-throughput-title">
    <div class="mstp-heading">
      <div><p class="eyebrow">SERIAL TRUNK CAPACITY PLANNING</p><h2 id="mstp-throughput-title">APDU throughput simulator</h2>
        <p class="field-hint">Tune the trunk, assign device behavior, and estimate how much polling traffic it can carry.</p></div>
      <label>Scenario<select v-model="preset" @change="loadPreset"><option v-if="preset === 'custom'" value="custom" disabled>Restored configuration</option><option value="supervisor">Supervisor: 1 request/sec per device</option><option value="distributed">Every device polls</option><option value="sparse">Sparse MACs, busy supervisor</option><option value="quiet">All devices listening</option></select></label>
    </div>

    <PdfExportDialog id="mstp-pdf-export" ref="pdfDialog" v-model:theme="pdfTheme" dark-description="Matches the simulator flow diagram" @export="exportPdf"><p class="field-hint">Exports the current traffic selection and source/destination detail, including the full diagram height.</p></PdfExportDialog>
    <div class="mstp-file-actions">
      <label>Simulation name<input v-model="simulationTitle" maxlength="160" aria-label="Simulation name"></label>
      <AppButton :disabled="!result.valid" @click="saveConfig">Save configuration</AppButton>
      <AppButton :disabled="loadingConfig" @click="configFile?.click()">{{ loadingConfig ? 'Restoring…' : 'Restore configuration' }}</AppButton>
      <AppButton @click="openCaptureAnalysis">Analyze packet capture</AppButton>
      <AppButton @click="resetDialog?.showModal()">Reset configuration</AppButton>
      <AppButton :disabled="!result.valid || exportingPdf" @click="pdfDialog?.open()">{{ exportingPdf ? 'Building PDF…' : 'Export PDF' }}</AppButton>
      <input ref="configFile" type="file" class="sr-only" tabindex="-1" accept="application/json,.json" aria-label="Restore MS/TP configuration file" @change="restoreConfig">
    </div>
    <p v-if="fileNotice" :role="fileError ? 'alert' : 'status'" :class="{ 'mstp-file-error': fileError }">{{ fileNotice }}</p>
    <details v-if="captureEvidence" class="mstp-advanced"><summary>Capture baseline · {{ captureEvidence.filename }}</summary><p class="field-hint">{{ captureEvidence.durationSeconds.toFixed(2) }} seconds · {{ captureEvidence.validFrames }} valid frames · {{ captureEvidence.workloads.length }} detailed capture patterns. Baseline evidence is retained with saved configurations; edits change the simulation, not the captured measurements.</p><AppButton size="sm" @click="regroupCapturedSchedules">Group captured schedules by heuristic</AppButton><ul><li v-for="warning in captureEvidence.warnings" :key="warning">{{ warning }}</li></ul><p class="field-hint capture-fingerprint">SHA-256: {{ captureEvidence.sha256 }}</p></details>
    <p v-if="storageNotice" class="field-hint" role="status">{{ storageNotice }}</p>
    <dialog ref="resetDialog" class="pdf-export-dialog" aria-labelledby="serial-reset-title">
      <h3 id="serial-reset-title">Reset simulation</h3>
      <p>Replace the trunk, device and scheduler configuration. Your device timing library is kept. The new configuration will be saved in this browser.</p>
      <div class="scheduler-actions"><AppButton @click="resetConfiguration('default')">Restore default scenario</AppButton><AppButton variant="danger" @click="resetConfiguration('empty')">Start with an empty trunk</AppButton><AppButton variant="quiet" @click="resetDialog?.close()">Cancel</AppButton></div>
    </dialog>

    <div class="mstp-settings">
      <fieldset><legend>Trunk & token</legend><div class="mstp-fields">
        <label>Protocol<select v-model="settings.protocol" aria-label="Trunk protocol" @change="changeProtocol"><option value="mstp">BACnet MS/TP</option><option value="arc156">ALC ARC156</option></select></label>
        <label>Baud rate<select v-model.number="settings.baudRate" :disabled="isArc"><option v-if="isArc" :value="156250">156,250 bps</option><option v-for="rate in baudRates" :key="rate" :value="rate">{{ rate.toLocaleString() }} bps</option></select></label>
        <label v-if="!isArc">Max Master<input v-model.number="settings.maxMaster" type="number" min="0" max="127"></label>
        <label v-if="!isArc">Default Max Info Frames<input v-model.number="settings.maxInfoFrames" type="number" min="1" max="255"></label>
        <label>Device count (including routers)<input :value="devices.length" aria-label="Device count" type="number" min="0" :max="isArc ? 99 : 128" @change="resizeDevices"></label>
      </div></fieldset>
      <fieldset><legend>Application traffic</legend><div class="mstp-fields">
        <label>Estimate window (seconds)<input v-model.number="settings.durationSeconds" type="number" min="1" max="86400"></label>
        <label>Queue depth / device<input v-model.number="settings.queueDepth" aria-label="Queue depth per device" type="number" min="1" max="1000"></label>
        <label>Transaction timeout (ms)<input v-model.number="settings.timeoutMs" aria-label="Transaction timeout" type="number" min="1" max="60000" ></label>
        <AppNumberField v-model="settings.retryCount" label="Retries after an in-flight timeout" aria-label="Request retry count" :min="0" :max="10" />
        <AppNumberField v-model="settings.maxOutstanding" label="Outstanding confirmed requests / source" aria-label="Outstanding requests per source" :min="0" :max="128" hint="0 = unlimited; 1 = serialized polling" />
        <label>Timeout scope<select v-model="settings.timeoutScope" aria-label="Timeout scope"><option value="transaction">Whole transaction, including queue wait</option><option value="reply">Reply wait after request transmission</option></select></label>
      </div></fieldset>
    </div>
    <div class="mstp-fields">
      <label>Timing assumptions<select v-model="timingPreset" aria-label="Timing assumptions" @change="applyTimingPreset"><option value="custom">Custom / current values</option><option value="minimum">{{ isArc ? 'ARCNET minimum link timing' : 'ASHRAE minimum link timing' }}</option><option value="maximum">{{ isArc ? 'ARCNET maximum link timing' : 'ASHRAE maximum link timing' }}</option><option value="midpoint">Specified-range midpoint</option><option value="mean">Sample mean per assigned profile</option><option value="median">Sample median per assigned profile</option></select></label>
    </div>
    <p class="field-hint">Minimum/maximum presets use link-timer limits, not measured controller performance. Midpoint is an arithmetic range midpoint. Mean/median use each assigned processing record’s samples; missing service statistics retain the trunk default. Application deadlines are independent.</p>
    <details v-if="isArc" class="mstp-advanced" open><summary>ARC156 link & bus reconfigurations</summary>
      <p class="field-hint">One packet per token visit, including each application reply. Processing runs while the token circulates. ARCNET link acknowledgments are separate from BACnet application replies.</p>
      <div class="mstp-fields">
        <label>Link turnaround (ms)<input v-model.number="settings.arc156.turnaroundMs" aria-label="ARC156 link turnaround" type="number" min=".0576" max="10" step=".01"></label>
        <label>Link response timeout (ms)<input v-model.number="settings.arc156.linkTimeoutMs" aria-label="ARC156 link timeout" type="number" min=".0576" max="100" step=".01"></label>
        <label>Unresponsive recipient every N directed packets (0 = none)<input v-model.number="settings.arc156.unresponsiveEvery" aria-label="ARC156 unresponsive recipient interval" type="number" min="0" max="1000000"></label>
      </div>
      <p class="field-hint">Link presets scale generic ARCNET 878.1 level-0 bounds to 156.25 kb/s. They are explicit planning approximations, not guaranteed ALC firmware timings. An unresponsive-recipient event waits the link timeout, sends no application packet, and leaves its application request awaiting its own deadline.</p>
      <AppButton size="sm" @click="addReconfiguration">Add bus reconfiguration</AppButton>
      <div v-for="event in settings.arc156.reconfigurations" :key="event.id" class="mstp-fields reconfiguration-event">
        <label>Start (seconds)<input v-model.number="event.startSeconds" :aria-label="`Reconfiguration ${event.id} start`" type="number" min="0" max="86400" step=".1"></label>
        <label>Duration (seconds)<input v-model.number="event.durationSeconds" :aria-label="`Reconfiguration ${event.id} duration`" type="number" min=".001" max="86400" step=".1"></label>
        <label>Reason<input v-model="event.reason" maxlength="256"></label><AppButton variant="quiet" size="sm" @click="settings.arc156.reconfigurations = settings.arc156.reconfigurations.filter(e => e.id !== event.id)">Remove reconfiguration</AppButton>
      </div>
      <p class="field-hint">ALC documents roughly 3 seconds for a reconfiguration. Scheduled intervals pause token use at the next safe dispatch boundary; arrivals and application deadlines continue. Overlaps merge. This models a bus outage and recovery with fixed membership, not electrical faults or individual node removal.</p>
    </details>
    <details class="mstp-advanced"><summary>Advanced timing & encapsulation</summary><div class="mstp-fields">
      <label>NPDU header (bytes)<input v-model.number="settings.npduBytes" type="number" min="2" max="50"></label>
      <label>Default reply / I-Am processing delay (ms)<input v-model.number="settings.replyDelayMs" type="number" min="0" :max="isArc ? 60000 : 250" step="0.1" ></label>
      <label v-if="!isArc">Token-use delay (ms)<input v-model.number="settings.tokenUseDelayMs" type="number" min="0" max="15" step="0.1"></label>
      <label v-if="!isArc">PFM timeout (ms)<input v-model.number="settings.usageTimeoutMs" type="number" min="20" max="100"></label>
      <label v-if="!isArc">Reply-start link timeout (ms)<input v-model.number="settings.replyStartTimeoutMs" aria-label="MS/TP reply-start timeout" type="number" min="255" max="300" step=".1"></label>
    </div></details>

    <div v-if="!result.valid" class="mstp-errors" role="alert"><strong>Check the configuration</strong><ul><li v-for="error in result.errors" :key="error">{{ error }}</li></ul></div>
    <div v-else class="mstp-results" aria-live="polite">
      <p class="mstp-status" :data-tone="health!.overallTone">{{ health!.overallStatus }}. All statistics describe the sample below.</p>
      <div class="mstp-metrics">
        <MstpMetric label="Completed requests / sec" :value="number(result.queue.scheduled.completedPerSecond)" :tone="health!.tone" :status="health!.status" :hint="`${number(result.scheduledOffered)} planned / sec · ${number(result.queue.scheduled.completedPerSecond * settings.durationSeconds, 0)} projected in ${settings.durationSeconds} sec`" test-id="completed-rate" />
        <MstpMetric label="Request success" :value="health!.successPercent === null ? '—' : `${number(health!.successPercent)}%`" :tone="health!.tone" status="Resolved requests" hint="Completed ÷ (completed + rejected + timed out); pending excluded" test-id="request-success" />
        <MstpMetric label="APDUs transmitted / sec" :value="number(result.queue.dataFrames / result.queue.sampleSeconds)" status="Traffic volume" hint="Includes requests, immediate replies, I-Am, and late replies" />
        <MstpMetric label="Wire occupancy" :value="`${number(health!.wirePercent)}%`" :tone="health!.wireTone" :status="health!.wirePercent >= 90 ? 'High occupancy (≥90%)' : 'Observed sample'" hint="Serialized frame bits, including token and maintenance traffic" />
        <MstpMetric label="Failed scheduled requests" :value="number(health!.failed, 0)" :tone="health!.failed > 0 ? 'bad' : result.queue.scheduled.offered > 0 ? 'good' : 'neutral'" :status="health!.failed > 0 ? 'Workload not being met' : 'None observed'" hint="Request queue rejections plus request timeouts" />
        <MstpMetric label="Average request latency" :value="latency(result.queue.scheduled.meanLatencyMs)" :tone="health!.latencyTone" :status="health!.latencyStatus" hint="Ready to completion; Who-Is ends when its broadcast is sent" test-id="mean-latency" />
        <MstpMetric label="Average request queue wait" :value="latency(result.queue.scheduled.meanWaitMs)" :tone="health!.latencyTone" :status="health!.latencyStatus" hint="Successful scheduled requests only; I-Am tracked separately" />
        <MstpMetric label="Queue-full rejections" :value="number(result.queue.rejected, 0)" :tone="result.queue.rejected > 0 ? 'bad' : result.queue.offered > 0 ? 'good' : 'neutral'" :status="result.queue.rejected > 0 ? 'Dropped work' : 'None observed'" hint="Includes generated I-Am; new work rejected when the source queue is full" test-id="queue-rejected" />
        <MstpMetric label="Timed-out work" :value="number(result.queue.timedOut, 0)" :tone="result.queue.timedOut > 0 ? 'bad' : result.queue.offered > 0 ? 'good' : 'neutral'" :status="result.queue.timedOut > 0 ? 'Expired work' : 'None observed'" hint="Includes generated I-Am; late replies still consume wire time" test-id="queue-timeouts" />
        <MstpMetric label="Peak queue / device" :value="`${health!.peak} / ${settings.queueDepth}`" :tone="health!.queueTone" :status="result.queue.rejected > 0 ? 'Queue overflow observed' : health!.peak >= settings.queueDepth ? 'Queue reached its limit' : 'Waiting queue headroom'" hint="Limit excludes in-flight work; applies to each device independently" test-id="queue-peak" />
        <MstpMetric label="Discovery I-Am sent" :value="`${result.queue.discovery.sent} / ${result.queue.discovery.expected}`" :tone="result.queue.discovery.rejected + result.queue.discovery.timedOut > 0 ? 'bad' : result.queue.discovery.sent < result.queue.discovery.expected ? 'warning' : 'neutral'" status="Generated discovery traffic" hint="Sent / expected after transmitted Who-Is broadcasts; may still be queued" test-id="discovery-sent" />
        <MstpMetric label="Pending work" :value="number(result.queue.pending, 0)" :tone="result.queue.pending > 0 ? 'warning' : 'neutral'" :status="result.queue.pending > 0 ? 'Still queued or in flight' : 'No unfinished work'" hint="Not counted as a timeout or failure before its deadline" />
      </div>
      <p class="field-hint">Queue sample: {{ number(result.queue.sampleSeconds) }} seconds · {{ result.queue.offered }} total work items = {{ result.queue.completed }} completed + {{ result.queue.rejected }} rejected + {{ result.queue.timedOut }} timed out + {{ result.queue.pending }} pending. Totals include automatic I-Am. {{ result.queue.projected ? 'Longer windows project the observed request completion rate.' : '' }} {{ result.queue.eventLimitReached ? 'Sample shortened by the event budget; it may not represent sustained behavior.' : '' }}</p>
      <MstpRequestFlow ref="requestFlow" :queue="result.queue" :input="{ ...settings, devices, schedulers }" />
      <details v-if="!isArc"><summary>Unconstrained token-budget reference</summary><p class="field-hint">Estimated rotation {{ number(result.rotationMs) }} ms · {{ number(result.capacity) }} work items/sec with every participating sender continuously backlogged. Includes expected discovery fan-out and mixed frame sizes, but assumes successful exchanges and excludes queue limits, deadlines, offline reply waits, retries and outstanding-request limits. Use the sampled comparison for failure scenarios. This reference is not the successful request rate.</p></details>
    </div>
    <MstpOfflineComparison v-if="result.valid" :input="simulationInput" :queue="result.queue" />
    <DeviceTimingLibrary :profiles="profiles" />
    <MstpSchedulerEditor :duration-seconds="settings.durationSeconds" :protocol="settings.protocol" :schedulers="schedulers" :devices="devices" :results="result.valid ? result.queue.schedulers : undefined" @add="addScheduler" @remove="removeScheduler" />

    <p v-if="isArc && result.valid" class="field-hint">ARC156 sample: {{ latency(result.queue.rotation.meanMs) }} mean token rotation · {{ latency(result.queue.rotation.maxMs) }} maximum · {{ result.queue.reconfiguration.events }} scheduled reconfigurations · {{ number(result.queue.reconfiguration.downtimeMs / 1000) }} seconds scheduled outage · {{ result.queue.devices.reduce((n, d) => n + d.responses.rejected, 0) }} reply queue rejections · {{ result.queue.devices.reduce((n, d) => n + d.linkTimeouts, 0) }} link timeouts. Rotation statistics include outages. Reply queue losses leave initiators waiting for their application deadlines.</p>
    <div class="mstp-device-heading"><div><h3>Devices & token budgets</h3><p class="field-hint">Listening token holders can answer reads and queue discovery I-Am. Non-token responders can answer directed reads but cannot originate I-Am without a proxy.</p></div>

    </div>
    <AppButton size="sm" @click="devices.forEach(d => d.offline = false)">Set all devices online</AppButton>
    <AppButton size="sm" :disabled="devices.length >= (isArc ? 99 : 128)" @click="addRouter">Add router</AppButton>
    <p class="field-hint">Scroll the table horizontally to see all settings and statistics.</p>
    <div class="mstp-table-wrap" role="region" aria-label="MS/TP device settings and statistics" tabindex="0"><table class="mstp-device-table">
      <caption class="sr-only">MS/TP device configuration, successful throughput, average completion latency, and finite queue statistics</caption>
      <thead><tr><th>Device</th><th>MAC</th><th>Behavior & device timing</th><th>{{ isArc ? 'Planned packets / sec' : 'Planned work / sec' }}</th><th>Info frames / token</th><th>{{ isArc ? 'Sent packets / sec' : 'Completed work / sec' }}</th><th>Avg initiated work latency*</th><th>Rejected / timed out</th><th>Queue now / peak</th></tr></thead>
      <tbody><tr v-for="(device, index) in devices" :key="device.id">
        <td><input v-model="device.name" :aria-label="`Device ${index + 1} name`"><select v-model="device.kind" :aria-label="`Device ${index + 1} kind`"><option value="device">Device</option><option value="router">Router</option></select><small v-if="result.valid" class="mstp-row-hint">Read replies: {{ number(isArc ? (queueDeviceResult(device.id)?.responses.sent ?? 0) / result.queue.sampleSeconds : incomingReplies.get(device.mac) ?? 0) }}/sec · I-Am: {{ queueDeviceResult(device.id)?.iamSent ?? 0 }}</small><small v-if="isArc && result.valid" class="mstp-row-hint">Reply queue: {{ queueDeviceResult(device.id)?.responses.waiting ?? 0 }} waiting · {{ queueDeviceResult(device.id)?.responses.rejected ?? 0 }} rejected</small></td>
        <td><input v-model.number="device.mac" :aria-label="`Device ${index + 1} MAC`" type="number" :min="isArc ? 1 : 0" :max="isArc ? 255 : device.role === 'responder' ? 254 : 127"></td>
        <td><select v-model="device.role" :aria-label="`Device ${index + 1} behavior`"><option value="poller">Can initiate requests</option><option value="listener">Listening (token holder)</option><option v-if="!isArc" value="responder">Responder (no token)</option></select>
          <AceToggle class="mstp-device-availability" :model-value="!!device.offline" label="Offline" :aria-label="`Device ${index + 1} offline`" @update:model-value="device.offline = $event" />
          <details><summary>Requester offline backoff · {{ device.backoffMode === 'fixed' ? `${device.backoffSeconds ?? 30} s` : 'None' }}</summary>
            <label>Offline backoff<select :value="device.backoffMode ?? 'none'" :aria-label="`Device ${index + 1} offline backoff`" @change="device.backoffMode = ($event.target as HTMLSelectElement).value as 'none' | 'fixed'"><option value="none">None (worst case)</option><option value="fixed">Fixed cooldown</option></select></label>
            <template v-if="device.backoffMode === 'fixed'">
              <AppNumberField :model-value="device.backoffSeconds ?? 30" label="Cooldown (seconds)" :aria-label="`Device ${index + 1} backoff seconds`" :min="1" :max="3600" @update:model-value="device.backoffSeconds = $event" />
              <AppNumberField :model-value="device.backoffFailureThreshold ?? 1" label="Failed retry cycles before cooldown" :aria-label="`Device ${index + 1} backoff failure threshold`" :min="1" :max="100" @update:model-value="device.backoffFailureThreshold = $event" />
            </template>
            <small class="mstp-row-hint">Applies to this device’s own confirmed requests, per destination across schedules. Forwarded external requests are unaffected. Existing queued work keeps its deadlines; new polls pause until cooldown ends.</small>
          </details>
          <details><summary>Response profile & timing</summary><label>Device profile<select v-model="device.profileId" :aria-label="`Device ${index + 1} timing profile`" @change="selectDeviceProfile(device)"><option value="">Unspecified / default</option><option v-for="p in compatibleProfiles" :key="p.id" :value="p.id">{{ p.vendor }} · {{ p.model }}</option></select></label>
          <label>Timing record<select v-model="device.timingRecordId" :aria-label="`Device ${index + 1} timing record`"><option value="">Automatic by service</option><option v-for="r in profileRecords(device)" :key="r.id" :value="r.id">{{ r.service }} · {{ r.evidence }} · {{ r.basis }}</option></select></label>
          <label>Statistic<select v-model="device.timingStatistic" :aria-label="`Device ${index + 1} timing statistic`"><option value="reported">Reported value</option><option value="minimum">Sample minimum</option><option value="maximum">Sample maximum</option><option value="mean">Sample mean</option><option value="median">Sample median</option></select></label>
          <label>Processing override (ms)<input :value="device.responseDelayMs ?? ''" :aria-label="`Device ${index + 1} response delay override`" type="number" min="0" :max="isArc ? 60000 : 250" step=".1" placeholder="Use profile / default" @input="device.responseDelayMs = ($event.target as HTMLInputElement).value === '' ? null : Number(($event.target as HTMLInputElement).value)"></label>
          </details><small class="mstp-row-hint">ReadProperty: {{ number(deviceTiming(device, 'read-property').delayMs) }} ms {{ deviceTiming(device, 'read-property').fallback ? '(default; no applicable value)' : '(profile / override)' }} · RPM: {{ number(deviceTiming(device, 'read-property-multiple').delayMs) }} ms {{ deviceTiming(device, 'read-property-multiple').fallback ? '(default)' : '(profile / override)' }}</small>
        </td>
        <td>{{ result.valid ? number(deviceResult(device.id)?.offered ?? 0) : '—' }}<small class="mstp-row-hint">Includes {{ isArc ? 'replies and ' : '' }}expected I-Am</small></td>
        <td><input :value="isArc ? 1 : device.maxInfoFrames ?? ''" :placeholder="isArc ? '1 (fixed)' : String(settings.maxInfoFrames)" :aria-label="`Device ${index + 1} Max Info Frames override`" type="number" min="1" max="255" :disabled="isArc || device.role === 'responder'" @input="setOverride(device, $event)"></td>
        <td class="mstp-completed" :class="{ 'mstp-warning': deviceResult(device.id)?.limited }">{{ result.valid ? number(isArc ? (queueDeviceResult(device.id)?.packetsSent ?? 0) / result.queue.sampleSeconds : queueDeviceResult(device.id)?.completedPerSecond ?? 0) : '—' }}</td>
        <td class="mstp-device-latency" :class="{ 'mstp-warning': deviceResult(device.id)?.limited }">{{ latency(queueDeviceResult(device.id)?.meanLatencyMs) }}</td>
        <td class="mstp-queue-stat">{{ result.valid ? `${queueDeviceResult(device.id)?.rejected ?? 0} / ${queueDeviceResult(device.id)?.timedOut ?? 0}` : '—' }}</td>
        <td class="mstp-queue-stat">{{ result.valid ? `${queueDeviceResult(device.id)?.waiting ?? 0} / ${queueDeviceResult(device.id)?.peakDepth ?? 0}` : '—' }}<small v-if="result.valid && result.queue.backoff.destinations.some(d => d.sourceId === device.id)" class="mstp-row-hint">{{ result.queue.backoff.destinations.filter(d => d.sourceId === device.id).reduce((sum, d) => sum + d.suppressed, 0) }} polls skipped by backoff</small></td>
      </tr></tbody>
    </table></div>
    <p v-if="!isArc" class="field-hint">Each initiated read uses one frame from the source’s token budget; its immediate reply bypasses the target’s queue and token budget. Who-Is and I-Am each consume one information frame on their respective senders. All schedulers and generated messages share the sender’s one FIFO queue. Device work/latency includes I-Am; scheduler request latency excludes it. Blank Info Frames uses the trunk default.</p>

    <section v-if="routers.length" class="router-loads" aria-label="Router load and queues">
      <h3>Router load & queues</h3>
      <article v-for="router in routers" :key="router.id" class="router-load" :data-testid="`router-load-${router.id}`">
        <h4>{{ router.name }} · MAC {{ router.mac }}</h4>
        <template v-if="queueDeviceResult(router.id)">
          <p>External ingress: {{ queueDeviceResult(router.id)!.router.ingressOffered }} requests offered / {{ queueDeviceResult(router.id)!.router.ingressCompleted }} completed.</p>
          <p>{{ isArc ? 'ARC156' : 'MS/TP' }} waiting queue: {{ queueDeviceResult(router.id)!.waiting }} / {{ settings.queueDepth }} now · {{ queueDeviceResult(router.id)!.peakDepth }} peak · {{ number(queueDeviceResult(router.id)!.meanDepth) }} average. {{ queueDeviceResult(router.id)!.rejected }} rejected · {{ queueDeviceResult(router.id)!.timedOut }} timed out.</p>
          <p>External egress: {{ queueDeviceResult(router.id)!.router.egressForwarded }} requests forwarded · {{ queueDeviceResult(router.id)!.router.forwardingInFlight }} forwarding in flight · {{ queueDeviceResult(router.id)!.router.peakForwarding }} peak · {{ number(queueDeviceResult(router.id)!.router.meanForwarding) }} average in flight.</p>
        </template>
      </article>
      <p class="field-hint">{{ isArc ? 'ARC156' : 'MS/TP' }} queue depth is waiting work for the router’s own token visits. External forwarding is shown separately; it is in-flight forwarding state, not a simulated IP transmit queue. External bandwidth and per-client IP concurrency are not modeled; the confirmed-request limit is shared by the physical source. Reply Postponed queues replies on the router’s token. Routed header sizes are adjustable estimates.</p>
    </section>
    <p v-if="isArc" class="field-hint">ARC156 requests, replies and I-Am each consume their sender’s one-packet token visit. The reply shares its responder’s FIFO queue with locally initiated traffic. A full reply queue drops that response; late application replies still consume wire time. Queue limits include response packets, while work-item totals count originating requests and I-Am only.</p>
    <details class="mstp-assumptions"><summary>How to interpret these estimates</summary>
      <p v-if="!isArc">ReadProperty, ReadPropertyMultiple and WriteProperty use one confirmed request and one immediate or postponed response. Sizes are editable planning estimates, not exact encodings or per-point guarantees. Segmentation, retries, CRC faults, lost tokens, and proxy discovery are not modeled.</p>
      <p>Global Who-Is is an unconfirmed broadcast (MS/TP MAC 255; ARC156 MAC 0). By default each other token holder queues one I-Am; capture imports can restrict responders by observed identity and instance range, even if it is configured as listening. It sends that I-Am on its own token visit, spending its own Max Info Frames and queue space. Non-token responders do not advertise themselves; a proxy would be required. I-Am responses are generated only after the Who-Is reaches the wire. Completing Who-Is means sending the broadcast, not completing discovery.</p>
      <p v-if="!isArc">External source requests are queued on their selected ingress router. External destinations use a selected egress router and configurable external round-trip delay; the original MS/TP initiator holds the token for an immediate reply. Reply Postponed instead releases the token and queues the reply at the recipient. Both external endpoints would bypass the trunk, so that combination is rejected. Routed NPDU size is a planning estimate, separate from APDU sizes.</p>
      <p>Read intervals are per target: 20 controllers at a 1-second interval means 20 requests/sec through one source. A run visits every target once, spaced across the interval; blank run count repeats until the window ends. Source MACs, targets, interval, start offset, run count, type, and sizes are independent for every scheduler.</p>
      <p v-if="!isArc">8N1 serial framing, 10-byte data-frame overhead, 8-byte token frames, and 40-bit turnaround are included. The configured NPDU header is added separately; global Who-Is and its I-Am traffic use at least 6 NPDU bytes for global routing. PFM gap scans remain amortized with Npoll=50. A sole token holder uses a virtual-visit maintenance approximation.</p>
      <p>Queues start empty. The limit counts waiting work per device, excluding in flight. Whole-transaction timeout includes queue wait; reply timeout starts at the last request bit and applies only to confirmed reads. In-flight confirmed requests can retry up to the configured count, rejoining the source FIFO. Queue expiry does not trigger retries. Each retry is counted as a separate offered attempt. Bytes already being sent are not interrupted by an application timeout; late replies still occupy the wire and may trigger discovery responses.</p>
      <p>Latency averages include successful scheduled requests only; failed, pending, and automatically generated I-Am work are excluded. Read latency ends at the final response bit; Who-Is latency ends at broadcast transmission. Inspect each scheduler’s results when combining service types. A shorter latency does not imply fewer failures.</p>
      <p>Metrics use colors, icons, and explicit status text. Any observed rejection or timeout is an error, full queues/backlogs are warnings, and raw throughput/volume references are informational. Near-deadline means ≥80% of a whole-transaction timeout; high wire occupancy means ≥90%. These are planning indicators, not protocol limits or hardware certification.</p>
      <p>Samples cover up to 60 seconds / 200,000 events. Counts and queue depths describe that sample; projected totals use its completion rate. Disabled and future schedulers may offer no work in the sample. Token-budget estimates are unconstrained averages and cannot guarantee individual scheduler performance.</p>
      <p v-if="isArc">ARC156 uses 156.25 kb/s, 11-bit information symbols, a 6-symbol delimiter, token/FBE/ACK control frames, a conservative 9-byte data overhead, and configurable link turnaround. Unicast uses buffer enquiry and link acknowledgments; broadcasts do not. Membership is fixed during scheduled blackout events. Collision detection, exact reconfiguration bursts, retries and firmware-specific recovery are not modeled. No MS/TP Poll For Master or Max Master scan is used.</p>
      <p>References: <a href="https://www.cypressenvirosystems.com/wp-content/uploads/ARC156-Wiring.pdf" target="_blank" rel="noopener noreferrer">ALC ARC156 wiring, token visits and reconfigurations (2011)</a> · <a href="https://bacnet.org/wp-content/uploads/sites/4/2022/06/NISTIR-7038.pdf" target="_blank" rel="noopener noreferrer">NIST BACnet LAN study: ARCNET replies wait for their own token</a> · <a href="https://store.chipkin.com/articles/how-often-should-a-bacnet-mstp-device-search-for-a-new-master" target="_blank" rel="noopener noreferrer">MS/TP maintenance and token budgets</a> · <a href="https://www.bacnetstack.com/documentation/data-links/bacnet-mstp/network-port/" target="_blank" rel="noopener noreferrer">MS/TP port and timing settings</a> · <a href="https://sourceforge.net/p/bacnet/discussion/402141/thread/df097814/" target="_blank" rel="noopener noreferrer">I-Am token-use behavior</a> · <a href="https://bacnet.org/wp-content/uploads/sites/4/2022/06/Karg_2010.pdf" target="_blank" rel="noopener noreferrer">MS/TP subordinate discovery and proxies</a>.</p>
    </details>
  </section>
</template>

<script setup lang="ts">
import { computed, reactive, ref, watch, onBeforeUnmount, onMounted } from 'vue';

import { groupCaptureSchedule, mstpWorkloadGroups } from '../lib/mstp-workload-groups';
import type { CaptureEvidence } from '../lib/mstp-capture';
import MstpSchedulerEditor from './MstpSchedulerEditor.vue';
import MstpMetric from './MstpMetric.vue';
import MstpRequestFlow from './MstpRequestFlow.vue';
import MstpOfflineComparison from './MstpOfflineComparison.vue';
import PdfExportDialog from './diagram/dialogs/PdfExportDialog.vue';
import DeviceTimingLibrary from './DeviceTimingLibrary.vue';
import { DEVICE_TIMING_SEEDS, responseTiming, type TimingStatistic, type SerialProtocol } from '../lib/device-timing';
import { createArc156Settings, mstpStandardTiming, arc156StandardTiming, type StandardTimingPreset } from '../lib/serial-timing';
import { parseMstpConfig, mstpFilename, type MstpConfig } from '../lib/mstp-config';
import AppButton from './AppButton.vue';
import AppNumberField from './AppNumberField.vue';
import AceToggle from './AceToggle.vue';
import { mstpHealth } from '../lib/mstp-health';
import { createMstpScheduler, type MstpService } from '../lib/mstp-schedulers';
import { calculateMstpThroughput, type MstpTrafficDevice } from '../lib/mstp-throughput';

const baudRates = [9600, 19200, 38400, 57600, 76800, 115200];
const preset = ref('supervisor');
const captureEvidence = ref<CaptureEvidence | undefined>();
const simulationTitle = ref('MS/TP trunk simulation');
const configFile = ref<HTMLInputElement | null>(null);
const fileNotice = ref('');
const fileError = ref(false);
const loadingConfig = ref(false);
const exportingPdf = ref(false);
const resetDialog = ref<HTMLDialogElement | null>(null);
const storageNotice = ref('');
const STORAGE_KEY = 'ace-serial-trunk-simulation-v2';
const pdfTheme = ref<'light' | 'dark'>('light');
const pdfDialog = ref<{ open: () => void; close: () => void } | null>(null);
const requestFlow = ref<InstanceType<typeof MstpRequestFlow> | null>(null);
const profiles = ref(structuredClone(DEVICE_TIMING_SEEDS));
const timingPreset = ref('custom');
const settings = reactive({ protocol: 'mstp' as SerialProtocol, arc156: createArc156Settings(), replyStartTimeoutMs: 255, baudRate: 38400, maxMaster: 7, maxInfoFrames: 10, confirmed: true,
  requestBytes: 20, responseBytes: 60, npduBytes: 2, replyDelayMs: 2, tokenUseDelayMs: 1,
  usageTimeoutMs: 20, durationSeconds: 60, queueDepth: 100, timeoutMs: 3000, timeoutScope: 'transaction' as 'transaction' | 'reply', retryCount: 0, maxOutstanding: 0 });
let nextId = 0;
const createDevice = (mac: number): MstpTrafficDevice => ({ id: nextId++, name: mac === 0 ? 'MS/TP router' : `Controller ${mac}`, kind: mac === 0 ? 'router' : 'device',
  mac, role: mac === 0 ? 'poller' : 'listener', targetMac: mac === 0 ? 1 : 0, targetMode: mac === 0 ? 'all' : 'single', pollsPerSecond: 1, maxInfoFrames: null, profileId: '', timingRecordId: '', timingStatistic: 'reported', responseDelayMs: null });
const devices = ref<MstpTrafficDevice[]>(Array.from({ length: 8 }, (_, index) => createDevice(index)));
let nextSchedulerId = 0;
const makeScheduler = (sourceId: number, service: MstpService = 'read-property') => {
  const s = createMstpScheduler(nextSchedulerId++, sourceId, service);
  if (devices.value.find(d => d.id === sourceId)?.kind === 'router') s.sourceEndpoint = 'external';
  return s;
};
const schedulers = ref([makeScheduler(devices.value[0].id)]);
const isArc = computed(() => settings.protocol === 'arc156');
const compatibleProfiles = computed(() => profiles.value.filter(p => p.protocols.includes(settings.protocol)));
const routers = computed(() => devices.value.filter(d => d.kind === 'router'));
const simulationInput = computed(() => ({ ...settings, devices: devices.value, schedulers: schedulers.value, deviceProfiles: profiles.value }));
const result = computed(() => calculateMstpThroughput(simulationInput.value));
function snapshot(draft = false): MstpConfig {
  return parseMstpConfig(JSON.parse(JSON.stringify({ format: 'bacnet-studio-mstp', version: 2,
    title: simulationTitle.value, capture: captureEvidence.value, input: { ...settings, devices: devices.value, schedulers: schedulers.value, deviceProfiles: profiles.value } })), { draft });
}
function notice(message: string, error = false) { fileNotice.value = message; fileError.value = error; }
function saveConfig() {
  try {
    const config = snapshot();
    const url = URL.createObjectURL(new Blob([JSON.stringify(config, null, 2)], { type: 'application/json' }));
    const link = document.createElement('a');
    link.href = url; link.download = `${mstpFilename(config.title)}.mstp.json`; link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    notice(`Configuration downloaded as ${link.download}.`);
  } catch (error) { notice(error instanceof Error ? error.message : 'Could not save the configuration.', true); }
}
async function restoreConfig(event: Event) {
  const element = event.target as HTMLInputElement;
  const file = element.files?.[0];
  if (!file) return;
  loadingConfig.value = true;
  try {
    if (file.size > 16 * 1024 * 1024) throw new Error('Choose a configuration file smaller than 16 MB.');
    const config = parseMstpConfig(JSON.parse(await file.text()));
    applyRestoredConfig(config);
    notice(`Restored ${config.title || 'MS/TP configuration'}: ${devices.value.length} stations and ${schedulers.value.length} schedulers.`);
  } catch (error) { notice(`Configuration was not restored. ${error instanceof Error ? error.message : 'Invalid configuration file.'}`, true); }
  finally { loadingConfig.value = false; element.value = ''; }
}
async function exportPdf() {
  pdfDialog.value?.close();
  exportingPdf.value = true;
  try {
    const config = snapshot();
    if (!requestFlow.value) throw new Error('The request flow is unavailable.');
    const diagram = await requestFlow.value.exportImage(pdfTheme.value);
    const { createMstpPdf } = await import('../lib/export-mstp-pdf');
    const pdf = await createMstpPdf(config, diagram);
    pdf.save(`${mstpFilename(config.title)}.pdf`);
    notice('Simulation PDF report downloaded.');
  } catch (error) { notice(error instanceof Error ? error.message : 'Could not export the PDF report.', true); }
  finally { exportingPdf.value = false; }
}
const health = computed(() => result.value.valid ? mstpHealth(result.value.queue, { ...settings, devices: devices.value }) : null);
function addScheduler(service: MstpService) {
  const source = devices.value.find(d => d.role === 'poller');
  schedulers.value.push(makeScheduler(source?.id ?? -1, service));
}
function removeScheduler(id: number) { schedulers.value = schedulers.value.filter(s => s.id !== id); }
const incomingReplies = computed(() => {
  const rates = new Map<number, number>();
  if (result.value.valid) {
    for (const target of result.value.queue.targets.filter(t => t.service === 'read-property' || t.service === 'read-property-multiple')) rates.set(target.targetMac, (rates.get(target.targetMac) ?? 0) + target.completedPerSecond);
  }
  return rates;
});
const number = (value: number, decimals = 2) => value.toLocaleString(undefined, { minimumFractionDigits: decimals, maximumFractionDigits: decimals });
const latency = (value: number | null | undefined) => value == null ? '—' : `${number(value)} ms`;
function queueDeviceResult(id: number) { return result.value.valid ? result.value.queue.devices.find(device => device.id === id) : undefined; }
function deviceResult(id: number) { return result.value.valid ? result.value.devices.find(device => device.id === id) : undefined; }
function setOverride(device: MstpTrafficDevice, event: Event) {
  const value = (event.target as HTMLInputElement).value;
  device.maxInfoFrames = value === '' ? null : Number(value);
}
function resizeDevices(event: Event) {
  const input = event.target as HTMLInputElement;
  const count = Number(input.value);
  if (!Number.isInteger(count) || count < 0 || count > (isArc.value ? 99 : 128)) { input.value = String(devices.value.length); return; }
  if (count < devices.value.length) devices.value.splice(count);
  while (devices.value.length < count) {
    const used = new Set(devices.value.map(device => device.mac));
    const mac = Array.from({ length: isArc.value ? 255 : 128 }, (_, index) => index + (isArc.value ? 1 : 0)).find(value => !used.has(value))!;
    devices.value.push(createDevice(mac));
  }
}
function addRouter() {
  const used = new Set(devices.value.map(d => d.mac));
  const mac = Array.from({ length: isArc.value ? 255 : 128 }, (_, i) => i + (isArc.value ? 1 : 0)).find(i => !used.has(i));
  if (mac === undefined) return;
  const d = createDevice(mac);
  Object.assign(d, { name: `Router ${routers.value.length + 1}`, kind: 'router', role: 'poller' });
  devices.value.push(d);
  if (!isArc.value) settings.maxMaster = Math.max(settings.maxMaster, mac);
}
function profileRecords(device: MstpTrafficDevice) { return profiles.value.find(p => p.id === device.profileId)?.records.filter(r => r.protocol === settings.protocol) ?? []; }
function selectDeviceProfile(device: MstpTrafficDevice) { device.timingRecordId = ''; device.timingStatistic = 'reported'; }
function deviceTiming(device: MstpTrafficDevice, service: string) { return responseTiming({ ...settings, devices: devices.value, deviceProfiles: profiles.value }, device, service); }
function applyTimingPreset() {
  if (timingPreset.value === 'mean' || timingPreset.value === 'median') { for (const d of devices.value) d.timingStatistic = timingPreset.value as TimingStatistic; return; }
  if (timingPreset.value === 'custom') return;
  const selected = timingPreset.value as StandardTimingPreset;
  if (isArc.value) Object.assign(settings.arc156, arc156StandardTiming(selected));
  else Object.assign(settings, mstpStandardTiming(selected));
}
function changeProtocol() {
  timingPreset.value = 'custom';
  if (isArc.value) {
    settings.baudRate = 156250;
    if (simulationTitle.value === 'MS/TP trunk simulation') simulationTitle.value = 'ARC156 trunk simulation';
    for (const d of devices.value) if (d.name === 'MS/TP router') d.name = 'ARC156 router';
    const zero = devices.value.find(d => d.mac === 0);
    if (zero) { const used = new Set(devices.value.map(d => d.mac)); const mac = Array.from({ length: 255 }, (_, i) => i + 1).find(n => !used.has(n))!; zero.mac = mac; for (const s of schedulers.value) if (s.targetMac === 0) s.targetMac = mac; }
  } else { settings.baudRate = 38400; if (simulationTitle.value === 'ARC156 trunk simulation') simulationTitle.value = 'MS/TP trunk simulation'; for (const d of devices.value) if (d.name === 'ARC156 router') d.name = 'MS/TP router'; }
}
function addReconfiguration() { const id = settings.arc156.reconfigurations.reduce((n, e) => Math.max(n, e.id + 1), 1); settings.arc156.reconfigurations.push({ id, startSeconds: 10, durationSeconds: 3, reason: 'Controller restart / ring rebuild' }); }
function loadPreset() {
  Object.assign(settings, { protocol: 'mstp', baudRate: 38400, maxMaster: preset.value === 'sparse' ? 127 : 7,
    maxInfoFrames: preset.value === 'distributed' ? 1 : 10, confirmed: true,
    requestBytes: 20, responseBytes: 60, npduBytes: 2, replyDelayMs: 2, tokenUseDelayMs: 1,
    usageTimeoutMs: 20, durationSeconds: 60, queueDepth: 100, timeoutMs: 3000, timeoutScope: 'transaction' as 'transaction' | 'reply', retryCount: 0, maxOutstanding: 0 });
  devices.value = Array.from({ length: 8 }, (_, index) => {
    const device = createDevice(preset.value === 'sparse' ? index * 8 : index);
    if (preset.value === 'sparse') { device.targetMode = 'single'; device.targetMac = index === 0 ? 8 : 0; device.pollsPerSecond = 100; }
    if (preset.value === 'distributed') { device.targetMode = 'single'; device.role = 'poller'; device.pollsPerSecond = 10; }
    if (preset.value === 'quiet') device.role = 'listener';
    return device;
  });
  schedulers.value = preset.value === 'quiet' ? [] : devices.value.filter(d => d.role === 'poller').map(d => {
    const scheduler = makeScheduler(d.id);
    if (preset.value === 'distributed') { scheduler.targetMode = 'single'; scheduler.targetMac = d.mac === 0 ? 1 : 0; scheduler.intervalSeconds = .1; }
    if (preset.value === 'sparse') scheduler.intervalSeconds = .01;
    return scheduler;
  });
}
function regroupCapturedSchedules() {
  const ids = new Set(captureEvidence.value?.workloads.map(w => w.id));
  schedulers.value.filter(s => ids.has(s.id)).forEach(s => groupCaptureSchedule(s, devices.value));
}
function openCaptureAnalysis() { window.location.hash = 'capture'; }
function acceptCaptureSimulation(event: Event) {
  try { applyCaptureConfig(parseMstpConfig(JSON.parse(JSON.stringify((event as CustomEvent).detail)))); }
  catch (e) { notice(e instanceof Error ? e.message : 'Could not use capture configuration.', true); }
}
onMounted(() => window.addEventListener('ace-open-capture-simulator', acceptCaptureSimulation));
onBeforeUnmount(() => window.removeEventListener('ace-open-capture-simulator', acceptCaptureSimulation));
function applyCaptureConfig(config: MstpConfig) { config.input.deviceProfiles = JSON.parse(JSON.stringify(profiles.value)); applyRestoredConfig(config); notice(`Imported capture: ${config.input.devices.length} stations and ${mstpWorkloadGroups(config.input.schedulers).length} workload groups. Review baud rate and timing assumptions before interpreting results.`); }
function applyRestoredConfig(config: MstpConfig) {
  const { devices: restoredDevices, schedulers: restoredSchedulers, deviceProfiles: restoredProfiles, ...restoredSettings } = config.input;
  Object.assign(settings, restoredSettings);
  profiles.value = restoredProfiles ?? structuredClone(DEVICE_TIMING_SEEDS); timingPreset.value = 'custom';
  devices.value = restoredDevices; schedulers.value = restoredSchedulers;
  simulationTitle.value = config.title;
  captureEvidence.value = config.capture;
  nextId = restoredDevices.reduce((n, d) => Math.max(n, d.id + 1), 0);
  nextSchedulerId = restoredSchedulers.reduce((n, s) => Math.max(n, s.id + 1), 0);
  preset.value = 'custom';
}
function persistConfiguration() {
  let serialized: string;
  try { serialized = JSON.stringify(snapshot(true)); } catch { return; } // incomplete numeric edits keep the last typed draft
  try { localStorage.setItem(STORAGE_KEY, serialized); storageNotice.value = 'Configuration saved automatically in this browser.'; }
  catch { storageNotice.value = 'Browser storage is unavailable or full. Use Save configuration to keep a download.'; }
}
function resetConfiguration(kind: 'default' | 'empty') {
  captureEvidence.value = undefined;
  resetDialog.value?.close();
  nextId = 0; nextSchedulerId = 0; preset.value = 'supervisor'; loadPreset();
  settings.arc156 = createArc156Settings(); settings.replyStartTimeoutMs = 255; timingPreset.value = 'custom';
  simulationTitle.value = kind === 'default' ? 'MS/TP trunk simulation' : 'Untitled serial trunk';
  if (kind === 'empty') { devices.value = []; schedulers.value = []; preset.value = 'custom'; nextId = 0; nextSchedulerId = 0; }
  fileNotice.value = ''; persistConfiguration();
}
try {
  const saved = localStorage.getItem(STORAGE_KEY);
  if (saved) { applyRestoredConfig(parseMstpConfig(JSON.parse(saved), { draft: true })); storageNotice.value = 'Restored your saved browser configuration.'; }
} catch { storageNotice.value = 'The saved browser draft could not be restored. Default settings are shown.'; }
let saveTimer: ReturnType<typeof setTimeout> | undefined;
watch([settings, devices, schedulers, profiles, simulationTitle, captureEvidence], () => { clearTimeout(saveTimer); saveTimer = setTimeout(persistConfiguration, 200); }, { deep: true, flush: 'post' });
window.addEventListener('pagehide', persistConfiguration);
onBeforeUnmount(() => { clearTimeout(saveTimer); persistConfiguration(); window.removeEventListener('pagehide', persistConfiguration); });
</script>

<style scoped>
.capture-fingerprint { overflow-wrap: anywhere; }
.mstp-calculator { display: grid; grid-template-columns: minmax(0, 1fr); gap: 1.3rem; min-width: 0; }
.scheduler-actions { display: flex; flex-wrap: wrap; gap: .75rem; margin-top: 1rem; }
.reconfiguration-event { margin: .8rem 0; }
.mstp-file-actions { display: flex; flex-wrap: wrap; gap: .75rem; align-items: end; }
.mstp-file-actions > label { flex: 1 1 15rem; }
.mstp-file-error { color: var(--ace-danger-text); }
.mstp-heading, .mstp-device-heading { display: flex; align-items: start; justify-content: space-between; gap: 1rem; flex-wrap: wrap; }
.mstp-heading > *, .mstp-device-heading > * { min-width: 0; max-width: 100%; }
.eyebrow { color: var(--primary); font: 600 .7rem var(--font-mono); letter-spacing: .08em; margin-bottom: .4rem; }
h2, h3 { font-family: var(--font-heading); margin: 0 0 .4rem; }
h2 { font-size: 1.4rem; } h3 { font-size: 1rem; }
.mstp-settings { display: grid; grid-template-columns: 1fr 1fr; gap: 1rem; }
fieldset { border: 1px solid var(--border-color); border-radius: var(--radius-md); padding: 1rem; min-width: 0; }
legend { padding: 0 .4rem; color: var(--secondary); font-size: .85rem; }
.mstp-fields { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: .85rem; }
label { display: grid; align-content: start; gap: .4rem; color: var(--text-secondary); font-size: .8rem; }
input, select { width: 100%; box-sizing: border-box; min-width: 0; }
input:disabled, select:disabled { opacity: .45; }
summary { cursor: pointer; color: var(--secondary); font-size: .9rem; }
.mstp-advanced .mstp-fields { margin-top: 1rem; grid-template-columns: repeat(4, minmax(0, 1fr)); }
.mstp-row-hint { display: block; color: var(--text-muted); font-size: .7rem; margin-top: .35rem; }
.mstp-table-wrap { min-width: 0; max-width: 100%; overflow-x: auto; border: 1px solid var(--border-color); border-radius: var(--radius-md); }
.mstp-table-wrap:focus-visible { outline: 2px solid var(--secondary); outline-offset: 2px; }
.mstp-device-table { border-collapse: collapse; width: 100%; min-width: 100rem; }
.mstp-device-table th { text-align: left; color: var(--text-secondary); font-size: .75rem; font-weight: 500; white-space: normal; }
.mstp-device-table th, .mstp-device-table td { padding: .65rem; border-bottom: 1px solid var(--border-color); vertical-align: middle; }
.mstp-device-table :is(th, td):nth-child(1) { min-width: 11rem; }
.mstp-device-table :is(th, td):nth-child(2) { min-width: 5.5rem; }
.mstp-device-table :is(th, td):nth-child(3) { min-width: 15rem; }
.mstp-device-table :is(th, td):nth-child(4) { min-width: 12rem; }
.mstp-device-table :is(th, td):nth-child(5), .mstp-device-table :is(th, td):nth-child(6) { min-width: 8rem; }
.mstp-device-table :is(th, td):nth-child(n+7) { min-width: 8rem; }
.mstp-device-table input, .mstp-device-table select { min-height: 2.6rem; padding: .55rem .65rem; font-size: .825rem; }
.mstp-device-table select { padding-right: 2rem; }
.mstp-device-table input[type="number"] { min-width: 4.2rem; font-family: var(--font-mono); }
.mstp-completed { color: var(--ace-text); font-family: var(--font-mono); text-align: right; }
.mstp-queue-stat { font-family: var(--font-mono); text-align: right; white-space: nowrap; }
.mstp-device-latency { font-family: var(--font-mono); text-align: right; white-space: nowrap; }
.mstp-warning { color: var(--warning); }
.mstp-errors { background: var(--error-bg); color: var(--error); padding: 1rem; border-radius: var(--radius-md); }
.mstp-errors ul { margin: .6rem 0 0; padding-left: 1.3rem; }
.mstp-results { display: grid; gap: 1rem; }
.mstp-status[data-tone="bad"] { color: var(--ace-danger-text); border-color: var(--ace-danger-border); }
.mstp-status[data-tone="warning"] { color: var(--ace-warning-text); border-color: var(--ace-warning-border); }
.mstp-status { padding: .8rem 1rem; border: 1px solid var(--border-color); border-radius: var(--radius-md); font-size: .9rem; }
.router-loads { display: grid; gap: .8rem; }
.router-load { padding: 1rem; border: 1px solid var(--ace-border); border-radius: var(--radius-md); background: var(--ace-bg-panel); }
.router-load p { margin: .5rem 0 0; font-size: .8rem; }
.mstp-metrics { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: .8rem; }
.mstp-assumptions p { margin-top: .8rem; color: var(--text-secondary); font-size: .85rem; line-height: 1.6; }
.mstp-assumptions a { color: var(--secondary); }
.sr-only { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); }
.mstp-device-availability { position: relative; display: flex; margin: .65rem 0; }
@media (max-width: 1000px) { .mstp-settings { grid-template-columns: 1fr; } .mstp-advanced .mstp-fields { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
@media (max-width: 600px) { .mstp-metrics { grid-template-columns: repeat(2, minmax(0, 1fr)); } .mstp-fields { grid-template-columns: 1fr; } .mstp-metrics strong { font-size: 1.15rem; } }
</style>
