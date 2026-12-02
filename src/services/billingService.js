import { supabase, isSupabaseConfigured } from './supabaseClient'
import { DataService, getStoredData, saveStoredData } from './dataService'

import { API_BASE_URL } from './apiConfig'

export const FALLBACK_PLANS = [
  {
    id: 'plan-trial',
    name: '14-Day Free Trial',
    tier: 'Trial',
    planCode: 'TRIAL',
    enabledTiers: ['school'],
    pricePKR: 0,
    billingCycle: '14-day trial',
    trialDays: 14,
    isTrial: true,
    maxStudents: 50,
    maxCampuses: 1,
    maxUsers: 15,
    storageGB: 1,
    features: ['students', 'attendance', 'classes', 'fees', 'exams', 'notices'],
    description: '14-Day evaluation trial for schools and institutes exploring the platform',
    isActive: true
  },
  {
    id: 'plan-primary-middle',
    name: 'Primary & Middle',
    tier: 'Primary & Middle',
    planCode: 'PRIMARY_MIDDLE',
    enabledTiers: ['school'],
    pricePKR: 20000,
    billingCycle: 'monthly',
    maxStudents: 1000,
    maxCampuses: 2,
    maxUsers: 35,
    storageGB: 5,
    features: ['students', 'attendance', 'classes', 'fees', 'exams', 'curriculum', 'timetable', 'notices'],
    description: 'Tailored for Playgroup, Nursery, Primary & Middle School campuses (Pre-K to Grade 8)',
    isActive: true
  },
  {
    id: 'plan-matric',
    name: 'Up to Matric',
    tier: 'Matric',
    planCode: 'MATRIC',
    enabledTiers: ['school'],
    pricePKR: 35000,
    billingCycle: 'monthly',
    maxStudents: 2500,
    maxCampuses: 5,
    maxUsers: 75,
    storageGB: 15,
    features: ['students', 'attendance', 'classes', 'fees', 'exams', 'curriculum', 'timetable', 'notices', 'bise_reports', 'sms_gateway'],
    description: 'Comprehensive academic, examination & fee management for High Schools & Matric / O-Levels institutions',
    isActive: true
  }
]

export const FALLBACK_SUBSCRIPTIONS = []

export const FALLBACK_INVOICES = []

export const BillingService = {
  calculateDaysRemaining(renewalDate) {
    if (!renewalDate) return 30
    const today = new Date()
    today.setHours(0, 0, 0, 0)
    const target = new Date(renewalDate)
    target.setHours(0, 0, 0, 0)
    const diffTime = target - today
    return Math.ceil(diffTime / (1000 * 60 * 60 * 24))
  },

  // 1. BILLING OVERVIEW
  async getBillingOverview() {
    try {
      const res = await fetch(`${API_BASE_URL}/api/billing/overview`)
      if (res.ok) return await res.json()
    } catch {
      // fallback
    }

    const subs = await this.getSubscriptions()
    const active = subs.filter(s => s.status === 'ACTIVE')
    const trial = subs.filter(s => s.status === 'TRIAL')
    const invoices = await this.getInvoices()
    const overdue = invoices.filter(i => i.status === 'OVERDUE')
    const mrrPKR = active.reduce((sum, s) => sum + (Number(s.pricePKR) || 0), 0)

    return {
      mrrPKR,
      arrPKR: mrrPKR * 12,
      totalSubscriptions: subs.length,
      activeCount: active.length,
      trialCount: trial.length,
      overdueInvoicesCount: overdue.length,
      totalInvoices: invoices.length
    }
  },

  // 2. PLANS CRUD
  async getPlans() {
    try {
      const res = await fetch(`${API_BASE_URL}/api/billing/plans`)
      if (res.ok) return await res.json()
    } catch {
      // fallback
    }

    if (isSupabaseConfigured && supabase) {
      const { data, error } = await supabase.from('subscription_plans').select('*').order('price_pkr', { ascending: true })
      if (!error && data && data.length > 0) return data
    }

    const local = localStorage.getItem('sms_platform_plans')
    if (local) {
      try { 
        const parsed = JSON.parse(local)
        if (parsed && Array.isArray(parsed)) {
          // If stored plans have legacy plan-school/plan-enterprise, migrate standard plans while keeping custom tiers
          const hasOld = parsed.some(p => p.id === 'plan-school' || p.id === 'plan-enterprise')
          const hasNew = parsed.some(p => p.id === 'plan-primary-middle' || p.id === 'plan-matric')
          if (hasOld && !hasNew) {
            const customOnly = parsed.filter(p => !['plan-trial', 'plan-school', 'plan-enterprise', 'plan-primary-middle', 'plan-matric'].includes(p.id))
            const migrated = [...FALLBACK_PLANS, ...customOnly]
            localStorage.setItem('sms_platform_plans', JSON.stringify(migrated))
            return migrated
          }
          if (!parsed.some(p => p.id === 'plan-trial' || p.tier === 'Trial')) {
            const trial = FALLBACK_PLANS.find(p => p.id === 'plan-trial')
            if (trial) {
              parsed.unshift(trial)
              localStorage.setItem('sms_platform_plans', JSON.stringify(parsed))
            }
          }
          // One-time migration: update legacy default 250-student limit on 14-Day Free Trial to 50
          if (!localStorage.getItem('sms_trial_plan_50_migrated')) {
            let changed = false
            const updated = parsed.map(p => {
              if ((p.id === 'plan-trial' || p.tier === 'Trial') && Number(p.maxStudents) === 250) {
                changed = true
                return { ...p, maxStudents: 50 }
              }
              return p
            })
            localStorage.setItem('sms_trial_plan_50_migrated', '1')
            if (changed) {
              localStorage.setItem('sms_platform_plans', JSON.stringify(updated))
              return updated
            }
          }
          return parsed
        }
      } catch {}
    }
    localStorage.setItem('sms_platform_plans', JSON.stringify(FALLBACK_PLANS))
    return FALLBACK_PLANS
  },

  async savePlan(planData) {
    try {
      if (planData.id && !planData.id.startsWith('new-')) {
        const res = await fetch(`${API_BASE_URL}/api/billing/plans/${planData.id}`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(planData)
        })
        if (res.ok) {
          DataService.logActivity('Platform Plan Updated', `Modified subscription plan: ${planData.name}`, 'Super Admin')
          return await res.json()
        }
      } else {
        const res = await fetch(`${API_BASE_URL}/api/billing/plans`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(planData)
        })
        if (res.ok) {
          DataService.logActivity('New Plan Created', `Added new subscription tier: ${planData.name}`, 'Super Admin')
          return await res.json()
        }
      }
    } catch {
      // fallback
    }

    const plans = await this.getPlans()
    let savedPlan
    if (planData.id && plans.some(p => p.id === planData.id)) {
      const idx = plans.findIndex(p => p.id === planData.id)
      plans[idx] = { ...plans[idx], ...planData }
      savedPlan = plans[idx]
    } else {
      savedPlan = {
        ...planData,
        id: 'plan-' + Date.now(),
        isActive: true
      }
      plans.push(savedPlan)
    }
    localStorage.setItem('sms_platform_plans', JSON.stringify(plans))
    DataService.logActivity('Subscription Plan Configured', `Saved plan: ${savedPlan.name} in local fallback`, 'Super Admin')
    return { success: true, plan: savedPlan }
  },

  async deletePlan(id) {
    try {
      await fetch(`${API_BASE_URL}/api/billing/plans/${id}`, { method: 'DELETE' })
    } catch {}

    const plans = await this.getPlans()
    const updated = plans.filter(p => p.id !== id)
    localStorage.setItem('sms_platform_plans', JSON.stringify(updated))
    DataService.logActivity('Plan Decommissioned', `Removed plan ID: ${id}`, 'Super Admin')
    return { success: true }
  },

  // 3. SUBSCRIPTIONS
  createInitialSubscriptionForInstitute(inst) {
    if (!inst) return null
    const tierName = inst.tier || inst.type || 'School'
    const planTierLower = (inst.planTier || '').toLowerCase()
    const isTrial = planTierLower.includes('trial') || (inst.status || '').toLowerCase().includes('trial')

    let planId = 'plan-primary-middle'
    let planName = 'Primary & Middle'
    let pricePKR = 20000
    let enabledTiers = ['school']

    if (isTrial) {
      planId = 'plan-trial'
      planName = '14-Day Free Trial'
      pricePKR = 0
      enabledTiers = ['school']
    } else if (planTierLower.includes('matric') || planTierLower.includes('high') || planTierLower.includes('network') || planTierLower.includes('enterprise')) {
      planId = 'plan-matric'
      planName = 'Up to Matric'
      pricePKR = 35000
      enabledTiers = ['school']
    }

    const startDate = new Date()
    const renewalDate = new Date()
    if (isTrial) {
      renewalDate.setDate(renewalDate.getDate() + 14)
    } else {
      renewalDate.setMonth(renewalDate.getMonth() + 1)
    }

    return {
      id: `sub_${inst.id || Date.now()}`,
      instituteId: inst.id,
      instituteName: inst.name,
      planId,
      planName: inst.planTier || planName,
      status: isTrial ? 'TRIAL' : (inst.status === 'Suspended' ? 'EXPIRED' : 'ACTIVE'),
      pricePKR,
      billingCycle: isTrial ? '14-day trial' : 'monthly',
      startDate: startDate.toISOString().slice(0, 10),
      renewalDate: renewalDate.toISOString().slice(0, 10),
      trialEndsAt: isTrial ? renewalDate.toISOString().slice(0, 10) : null,
      enabledTiers: inst.enabledTiers || enabledTiers,
      autoRenew: true,
      lastPaymentDate: isTrial ? null : startDate.toISOString().slice(0, 10),
      paymentMethod: 'Bank Transfer'
    }
  },

  async getSubscriptions() {
    try {
      const res = await fetch(`${API_BASE_URL}/api/billing/subscriptions`)
      if (res.ok) return await res.json()
    } catch {}

    if (isSupabaseConfigured && supabase) {
      const { data, error } = await supabase.from('institute_subscriptions').select('*')
      if (!error && data && data.length > 0) return data
    }

    let subs = []
    const local = localStorage.getItem('sms_institute_subscriptions')
    if (local) {
      try { 
        const parsed = JSON.parse(local)
        if (Array.isArray(parsed)) {
          const demoInstKeywords = ['beaconhouse', 'city school', 'roots international', 'al-huda']
          const demoSubIds = ['sub-1', 'sub-2', 'sub-3', 'sub-4', 'c1000000-0000-0000-0000-000000000001', 'c1000000-0000-0000-0000-000000000002', 'c1000000-0000-0000-0000-000000000003', 'c1000000-0000-0000-0000-000000000004']
          subs = parsed.filter(s => {
            if (!s) return false
            if (demoSubIds.includes(s.id) || demoSubIds.includes(s.instituteId)) return false
            const name = (s.instituteName || '').toLowerCase()
            if (demoInstKeywords.some(k => name.includes(k))) return false
            return true
          })
        }
      } catch {}
    }

    // Auto-sync with registered institutes: Ensure every registered campus has an active subscription record
    try {
      const stored = getStoredData()
      const registeredInstitutes = stored?.institutes || []
      let mutated = false

      registeredInstitutes.forEach(inst => {
        if (!inst || !inst.id) return
        const exists = subs.some(s => s.instituteId === inst.id || (s.instituteName && inst.name && s.instituteName.toLowerCase() === inst.name.toLowerCase()))
        if (!exists) {
          const autoSub = this.createInitialSubscriptionForInstitute(inst)
          if (autoSub) {
            subs.push(autoSub)
            mutated = true
          }
        }
      })

      if (mutated || (local && subs.length !== JSON.parse(local).length)) {
        localStorage.setItem('sms_institute_subscriptions', JSON.stringify(subs))
      }
    } catch {}

    return subs.map(s => ({
      ...s,
      daysRemaining: this.calculateDaysRemaining(s.renewalDate)
    }))
  },

  getSubscriptionForInstitute(instituteId) {
    const local = localStorage.getItem('sms_institute_subscriptions')
    let subs = []
    if (local) {
      try { subs = JSON.parse(local) } catch {}
    }
    let sub = subs.find(s => s.instituteId === instituteId)
    if (!sub) {
      try {
        const stored = getStoredData()
        const inst = (stored?.institutes || []).find(i => i.id === instituteId)
        if (inst) {
          sub = this.createInitialSubscriptionForInstitute(inst)
          if (sub) {
            subs.push(sub)
            localStorage.setItem('sms_institute_subscriptions', JSON.stringify(subs))
          }
        }
      } catch {}
    }
    if (!sub) return null
    const daysRemaining = this.calculateDaysRemaining(sub.renewalDate)
    return {
      ...sub,
      daysRemaining,
      isApproachingDeadline: daysRemaining <= 5 && daysRemaining >= 0 && !sub.isWaived
    }
  },

  getInstituteStudentLimit(instituteIdOrInst) {
    return DataService.getStudentQuota(instituteIdOrInst)
  },

  async updateSubscription(subData) {
    const subs = await this.getSubscriptions()
    const idx = subs.findIndex(s => s.id === subData.id)
    if (idx !== -1) {
      subs[idx] = { ...subs[idx], ...subData }
      localStorage.setItem('sms_institute_subscriptions', JSON.stringify(subs))
      DataService.logActivity('Subscription Modified', `Updated tier for ${subs[idx].instituteName} to ${subs[idx].planName}`, 'Super Admin')
      return { success: true, subscription: subs[idx] }
    }
    return { success: false }
  },

  async renewSubscription(id) {
    try {
      const res = await fetch(`${API_BASE_URL}/api/billing/subscriptions/${id}/renew`, { method: 'POST' })
      if (res.ok) {
        DataService.logActivity('Subscription Renewed', `Extended subscription billing cycle for ID: ${id}`, 'Super Admin')
        return await res.json()
      }
    } catch {}

    const subs = await this.getSubscriptions()
    const sub = subs.find(s => s.id === id)
    if (sub) {
      const nextDate = new Date()
      nextDate.setMonth(nextDate.getMonth() + 1)
      sub.status = 'ACTIVE'
      sub.isWaived = false
      sub.waiveReason = ''
      sub.extendedUntil = null
      sub.renewalDate = nextDate.toISOString().slice(0, 10)
      localStorage.setItem('sms_institute_subscriptions', JSON.stringify(subs))
      DataService.logActivity('Subscription Renewed', `Manually renewed subscription for ${sub.instituteName}`, 'Super Admin')
      return { success: true, subscription: sub }
    }
    return { success: false }
  },

  // SUPER ADMIN OVERRIDE 1: Waive Month (Complimentary Cycle)
  async waiveCurrentMonth(id, reason = 'Waived by Super Admin as complimentary cycle') {
    const subs = await this.getSubscriptions()
    const sub = subs.find(s => s.id === id)
    if (sub) {
      sub.isWaived = true
      sub.waiveReason = reason
      sub.status = 'ACTIVE'
      
      // Advance renewal date to next cycle
      const nextDate = new Date(sub.renewalDate || new Date())
      nextDate.setMonth(nextDate.getMonth() + 1)
      sub.renewalDate = nextDate.toISOString().slice(0, 10)

      localStorage.setItem('sms_institute_subscriptions', JSON.stringify(subs))

      // Update pending invoice if exists
      const invoices = await this.getInvoices()
      const inv = invoices.find(i => i.instituteId === sub.instituteId && i.status !== 'PAID')
      if (inv) {
        inv.status = 'PAID'
        inv.amountPKR = 0
        inv.notes = `Fee waived: ${reason}`
        inv.paymentMethod = 'Waived / Free Cycle'
        localStorage.setItem('sms_platform_invoices', JSON.stringify(invoices))
      }

      DataService.logActivity('Platform Fee Waived', `Waived subscription charges for ${sub.instituteName}: ${reason}`, 'Super Admin')
      return { success: true, subscription: sub }
    }
    return { success: false }
  },

  // SUPER ADMIN OVERRIDE 2: Extend Payment Deadline / Grace Period
  async extendDeadline(id, newDate, reason = 'Grace period extension granted by Super Admin') {
    const subs = await this.getSubscriptions()
    const sub = subs.find(s => s.id === id)
    if (sub) {
      sub.renewalDate = newDate
      sub.extendedUntil = newDate
      sub.status = 'ACTIVE'
      localStorage.setItem('sms_institute_subscriptions', JSON.stringify(subs))
      DataService.logActivity('Deadline Extended', `Extended payment deadline for ${sub.instituteName} to ${newDate}: ${reason}`, 'Super Admin')
      return { success: true, subscription: sub }
    }
    return { success: false }
  },

  // SUPER ADMIN OVERRIDE 3: Switch Plan & Enabled Tiers
  async updateSubscriptionPlan(id, planId, enabledTiers = null, pricePKR = null) {
    const subs = await this.getSubscriptions()
    const sub = subs.find(s => s.id === id || s.instituteId === id)
    const plans = await this.getPlans()
    const targetPlan = plans.find(p => p.id === planId)

    if (sub && targetPlan) {
      sub.planId = planId
      sub.planName = targetPlan.name
      sub.pricePKR = pricePKR !== null ? Number(pricePKR) : targetPlan.pricePKR
      sub.enabledTiers = enabledTiers || targetPlan.enabledTiers || ['school']

      localStorage.setItem('sms_institute_subscriptions', JSON.stringify(subs))

      // Synchronize Institute object in global store
      const data = getStoredData()
      const inst = (data.institutes || []).find(i => i.id === sub.instituteId)
      if (inst) {
        inst.planTier = targetPlan.name
        inst.planType = targetPlan.planCode || 'CUSTOM'
        inst.enabledTiers = sub.enabledTiers
        saveStoredData(data)
      }

      DataService.logActivity('Subscription Plan Changed', `Assigned ${targetPlan.name} to ${sub.instituteName}`, 'Super Admin')
      return { success: true, subscription: sub }
    }
    return { success: false }
  },

  async extendTrial(id) {
    try {
      const res = await fetch(`${API_BASE_URL}/api/billing/subscriptions/${id}/extend-trial`, { method: 'POST' })
      if (res.ok) {
        DataService.logActivity('Trial Extended', `Granted 14-day trial extension for ID: ${id}`, 'Super Admin')
        return await res.json()
      }
    } catch {}

    const subs = await this.getSubscriptions()
    const sub = subs.find(s => s.id === id)
    if (sub) {
      const extendDate = new Date()
      extendDate.setDate(extendDate.getDate() + 14)
      sub.status = 'TRIAL'
      sub.trialEndsAt = extendDate.toISOString().slice(0, 10)
      sub.renewalDate = extendDate.toISOString().slice(0, 10)
      localStorage.setItem('sms_institute_subscriptions', JSON.stringify(subs))
      DataService.logActivity('Trial Extended', `Granted 14-day trial extension for ${sub.instituteName}`, 'Super Admin')
      return { success: true, subscription: sub }
    }
    return { success: false }
  },

  // 4. INVOICES
  async getInvoices() {
    try {
      const res = await fetch(`${API_BASE_URL}/api/billing/invoices`)
      if (res.ok) return await res.json()
    } catch {}

    if (isSupabaseConfigured && supabase) {
      const { data, error } = await supabase.from('platform_invoices').select('*').order('issue_date', { ascending: false })
      if (!error && data && data.length > 0) return data
    }

    const local = localStorage.getItem('sms_platform_invoices')
    if (local) {
      try { return JSON.parse(local) } catch {}
    }
    localStorage.setItem('sms_platform_invoices', JSON.stringify(FALLBACK_INVOICES))
    return FALLBACK_INVOICES
  },

  async createInvoice(invoiceData) {
    try {
      const res = await fetch(`${API_BASE_URL}/api/billing/invoices`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(invoiceData)
      })
      if (res.ok) return await res.json()
    } catch {}

    const invoices = await this.getInvoices()
    const newInv = {
      ...invoiceData,
      id: invoiceData.id || `inv-${Date.now()}`,
      invoiceNumber: invoiceData.invoiceNumber || `INV-${Date.now().toString().slice(-6)}`,
      status: invoiceData.status || 'PENDING',
      issueDate: invoiceData.issueDate || new Date().toISOString().slice(0, 10)
    }

    invoices.unshift(newInv)
    localStorage.setItem('sms_platform_invoices', JSON.stringify(invoices))
    DataService.logActivity('Invoice Created', `Issued invoice ${newInv.invoiceNumber} for ${newInv.instituteName}`, 'Super Admin')
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new Event('sms_billing_updated'))
    }
    return { success: true, invoice: newInv }
  },

  async markInvoicePaid(id, transactionRef = '') {
    const ref = String(transactionRef || '').trim() || `LOCAL-${Date.now()}`
    try {
      await fetch(`${API_BASE_URL}/api/billing/invoices/${id}/pay`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ transactionRef: ref })
      })
    } catch {}

    const applyPaid = (list) => {
      if (!Array.isArray(list)) return null
      const inv = list.find(i => i.id === id)
      if (!inv) return null
      inv.status = 'PAID'
      inv.paidDate = new Date().toISOString().slice(0, 10)
      inv.transactionRef = ref
      return inv
    }

    let updated = null
    try {
      const local = JSON.parse(localStorage.getItem('sms_platform_invoices') || '[]')
      updated = applyPaid(local)
      if (updated) localStorage.setItem('sms_platform_invoices', JSON.stringify(local))
    } catch {}

    if (!updated) {
      const invoices = await this.getInvoices()
      updated = applyPaid(invoices)
      if (updated) localStorage.setItem('sms_platform_invoices', JSON.stringify(invoices))
    }

    if (!updated) return { success: false }

    DataService.logActivity('Invoice Payment Recorded', `Marked invoice ${updated.invoiceNumber || id} as PAID in the local ledger. Ref: ${ref}`, 'Super Admin')
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new Event('sms_billing_updated'))
    }
    return { success: true, invoice: updated }
  },

  async sendPaymentReminder(id) {
    try {
      await fetch(`${API_BASE_URL}/api/billing/invoices/${id}/remind`, { method: 'POST' })
    } catch {}

    const reminder = {
      id: `rem-${Date.now()}`,
      invoiceId: id,
      createdAt: new Date().toISOString(),
      channel: 'local-log',
      status: 'LOGGED_ONLY'
    }
    try {
      const existing = JSON.parse(localStorage.getItem('sms_payment_reminders') || '[]')
      const list = Array.isArray(existing) ? existing : []
      localStorage.setItem('sms_payment_reminders', JSON.stringify([reminder, ...list].slice(0, 100)))
    } catch {}

    DataService.logActivity('Payment Reminder Logged', `Reminder for invoice ${id} saved locally. No email or SMS gateway is connected.`, 'Super Admin')
    return { success: true, delivered: false, message: 'Reminder saved on this device. Email or SMS was not sent.' }
  }
}
