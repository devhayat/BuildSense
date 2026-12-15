/**
 * BuildSense Application Constants
 *
 * Centralizes navigation definitions, static Tailwind role themes, default
 * regional rate cards, SaaS plan tiers, and explicitly labeled demo presets.
 */
import React from 'react';
import { LayoutGrid, FileText, Users, Settings } from 'lucide-react';
import { Project, BOQItem, ProjectTemplate, SteelDetail, RateCard, UserRole, PlanDefinition } from './types';

export const NAV_ITEMS = [
  { id: 'dashboard', label: 'Dashboard', icon: <LayoutGrid className="w-5 h-5" /> },
  { id: 'projects', label: 'Projects', icon: <FileText className="w-5 h-5" /> },
  { id: 'mentorship', label: 'AI Mentor', icon: <Users className="w-5 h-5" /> },
  { id: 'settings', label: 'Settings', icon: <Settings className="w-5 h-5" /> },
];

/**
 * Static Tailwind class maps per UserRole so Vite + Tailwind v4 CSS purging
 * preserves every class name reliably in production builds.
 */
export interface RoleTheme {
  accentBg: string;
  accentBgHover: string;
  accentText: string;
  accentBorder: string;
  softBg: string;
  softText: string;
  softBorder: string;
  shadow: string;
  badge: string;
}

export const ROLE_THEMES: Record<UserRole, RoleTheme> = {
  'Civil Engineer': {
    accentBg: 'bg-indigo-600',
    accentBgHover: 'hover:bg-indigo-700',
    accentText: 'text-indigo-600',
    accentBorder: 'border-indigo-600',
    softBg: 'bg-indigo-50',
    softText: 'text-indigo-700',
    softBorder: 'border-indigo-200',
    shadow: 'shadow-indigo-500/20',
    badge: 'bg-indigo-100 text-indigo-700 border-indigo-200',
  },
  Contractor: {
    accentBg: 'bg-amber-600',
    accentBgHover: 'hover:bg-amber-700',
    accentText: 'text-amber-600',
    accentBorder: 'border-amber-600',
    softBg: 'bg-amber-50',
    softText: 'text-amber-700',
    softBorder: 'border-amber-200',
    shadow: 'shadow-amber-500/20',
    badge: 'bg-amber-100 text-amber-700 border-amber-200',
  },
  Student: {
    accentBg: 'bg-emerald-600',
    accentBgHover: 'hover:bg-emerald-700',
    accentText: 'text-emerald-600',
    accentBorder: 'border-emerald-600',
    softBg: 'bg-emerald-50',
    softText: 'text-emerald-700',
    softBorder: 'border-emerald-200',
    shadow: 'shadow-emerald-500/20',
    badge: 'bg-emerald-100 text-emerald-700 border-emerald-200',
  },
  Admin: {
    accentBg: 'bg-slate-800',
    accentBgHover: 'hover:bg-slate-900',
    accentText: 'text-slate-800',
    accentBorder: 'border-slate-800',
    softBg: 'bg-slate-100',
    softText: 'text-slate-700',
    softBorder: 'border-slate-300',
    shadow: 'shadow-slate-500/20',
    badge: 'bg-slate-100 text-slate-700 border-slate-200',
  },
};

export function getRoleTheme(role: string): RoleTheme {
  return ROLE_THEMES[role as UserRole] || ROLE_THEMES['Civil Engineer'];
}

/**
 * Editable default Schedule of Rates (Rate Cards) so deterministic BOQs
 * compute realistic regional cost totals immediately.
 */
export const DEFAULT_RATE_CARDS: RateCard[] = [
  {
    id: 'rc_india_dsr',
    name: 'India CPWD / Market Baseline (INR)',
    region: 'India',
    currencySymbol: '₹',
    rates: {
      Excavation: { category: 'Excavation', unit: 'm³', rate: 380, notes: 'Mechanical + manual dressing up to 1.5m' },
      PCC: { category: 'PCC', unit: 'm³', rate: 5200, notes: 'M10/M15 plain cement concrete 1:3:6' },
      Concrete: { category: 'Concrete', unit: 'm³', rate: 7800, notes: 'M25 RMC supply & placing excl. formwork' },
      Formwork: { category: 'Formwork', unit: 'm²', rate: 580, notes: 'Steel/ply shuttering & propping' },
      Steel: { category: 'Steel', unit: 'MT', rate: 68000, notes: 'Fe500D TMT supply, cutting, bending & tying' },
      Brickwork: { category: 'Brickwork', unit: 'm²', rate: 1350, notes: '230mm masonry in CM 1:6' },
      Plaster: { category: 'Plaster', unit: 'm²', rate: 340, notes: '12-15mm cement plaster CM 1:4/1:6' },
      Flooring: { category: 'Flooring', unit: 'm²', rate: 1450, notes: 'Vitrified tiles + screed bed' },
    },
  },
  {
    id: 'rc_us_baseline',
    name: 'US Commercial Baseline (USD)',
    region: 'United States',
    currencySymbol: '$',
    rates: {
      Excavation: { category: 'Excavation', unit: 'm³', rate: 32, notes: 'Trench & footing excavation' },
      PCC: { category: 'PCC', unit: 'm³', rate: 145, notes: 'Lean concrete blinding' },
      Concrete: { category: 'Concrete', unit: 'm³', rate: 215, notes: '4000 PSI structural concrete placed' },
      Formwork: { category: 'Formwork', unit: 'm²', rate: 68, notes: 'Forming & stripping' },
      Steel: { category: 'Steel', unit: 'MT', rate: 1650, notes: 'Grade 60 rebar fabricated & placed' },
      Brickwork: { category: 'Brickwork', unit: 'm²', rate: 125, notes: 'CMU / masonry wall' },
      Plaster: { category: 'Plaster', unit: 'm²', rate: 38, notes: 'Cement render / drywall finish' },
      Flooring: { category: 'Flooring', unit: 'm²', rate: 95, notes: 'Commercial tile / finish' },
    },
  },
  {
    id: 'rc_uae_baseline',
    name: 'UAE Market Baseline (AED)',
    region: 'UAE',
    currencySymbol: 'AED ',
    rates: {
      Excavation: { category: 'Excavation', unit: 'm³', rate: 45, notes: 'Foundation excavation & disposal' },
      PCC: { category: 'PCC', unit: 'm³', rate: 260, notes: 'Blinding concrete 75-100mm' },
      Concrete: { category: 'Concrete', unit: 'm³', rate: 420, notes: 'C40 OPC/SRC ready-mix placed' },
      Formwork: { category: 'Formwork', unit: 'm²', rate: 95, notes: 'Shuttering & falsework' },
      Steel: { category: 'Steel', unit: 'MT', rate: 2950, notes: 'B500B deformed steel rebar' },
      Brickwork: { category: 'Brickwork', unit: 'm²', rate: 115, notes: '200mm hollow/solid blockwork' },
      Plaster: { category: 'Plaster', unit: 'm²', rate: 42, notes: 'Internal/external sand-cement plaster' },
      Flooring: { category: 'Flooring', unit: 'm²', rate: 165, notes: 'Porcelain tiling & screed' },
    },
  },
];

/**
 * DEMO DATA — Explicit sample placeholders shown before the user uploads a real CAD drawing.
 */
export const MOCK_PROJECTS: Project[] = [
  {
    id: 'prj_demo_001',
    name: 'Sample Residential G+3 Frame (Demo)',
    location: 'Mumbai, IN',
    buildingType: 'Residential',
    floors: 4,
    floorHeight: 3.0,
    excavationDepth: 1.5,
    workingSpace: 0.3,
    slabThickness: 0.125,
    wallThickness: 0.23,
    budget: 14500000,
    currencySymbol: '₹',
    rateCardId: 'rc_india_dsr',
    timeline: '14 Months',
    status: 'Draft',
    createdAt: new Date('2026-01-15T10:00:00Z'),
    isDemoData: true,
    analysisMode: 'demo',
  },
];

export const MOCK_BOQ: BOQItem[] = [
  {
    id: 'demo_1',
    category: 'Excavation',
    description: 'Earthwork in excavation for foundation trenches (DEMO PLACEHOLDER)',
    quantity: 320,
    unit: 'm³',
    rate: 380,
    total: 121600,
    confidence: 0,
    reasoning: 'Demo placeholder — upload a real .DXF, .DWG, or .PDF CAD drawing to measure exact quantities.',
    dataSource: 'demo',
  },
  {
    id: 'demo_2',
    category: 'Concrete',
    description: 'M25 grade RCC for footings, columns, beams, and slabs (DEMO PLACEHOLDER)',
    quantity: 185,
    unit: 'm³',
    rate: 7800,
    total: 1443000,
    confidence: 0,
    reasoning: 'Demo placeholder — not calculated from any real drawing.',
    dataSource: 'demo',
  },
  {
    id: 'demo_3',
    category: 'Steel',
    description: 'Fe500D grade TMT reinforcement bars (DEMO PLACEHOLDER)',
    quantity: 16.5,
    unit: 'MT',
    rate: 68000,
    total: 1122000,
    confidence: 0,
    reasoning: 'Demo placeholder — not calculated from any real drawing.',
    dataSource: 'demo',
  },
  {
    id: 'demo_4',
    category: 'Brickwork',
    description: '230mm thick brick masonry in CM 1:6 (DEMO PLACEHOLDER)',
    quantity: 640,
    unit: 'm²',
    rate: 1350,
    total: 864000,
    confidence: 0,
    reasoning: 'Demo placeholder — not calculated from any real drawing.',
    dataSource: 'demo',
  },
];

export const MOCK_TEMPLATES: ProjectTemplate[] = [
  {
    id: 't_001',
    name: 'G+4 Residential RCC Frame',
    buildingType: 'Residential',
    floors: 5,
    description: 'Baseline structural configuration for mid-rise residential RCC buildings (3.0m floor-to-floor).',
    baseBoq: [{ category: 'Concrete', unit: 'm³' }, { category: 'Steel', unit: 'MT' }],
  },
  {
    id: 't_002',
    name: 'Commercial Retail Plaza',
    buildingType: 'Commercial',
    floors: 3,
    description: 'Wide-span commercial frame baseline with higher live load steel ratios.',
    baseBoq: [{ category: 'Concrete', unit: 'm³' }, { category: 'Flooring', unit: 'm²' }],
  },
];

export const MOCK_STEEL_DETAILS: SteelDetail[] = [
  {
    id: 'st_demo_1',
    barMark: 'C1-MAIN (DEMO)',
    elementType: 'Column',
    diameter: 16,
    spacing: 150,
    shape: 'Straight',
    totalWeight: 1.2,
    dataSource: 'demo',
  },
  {
    id: 'st_demo_2',
    barMark: 'B1-TOP (DEMO)',
    elementType: 'Beam',
    diameter: 20,
    spacing: 125,
    shape: 'L-Bent',
    totalWeight: 2.8,
    dataSource: 'demo',
  },
];

export const PLAN_CATALOG: PlanDefinition[] = [
  {
    id: 'free',
    name: 'Starter Trial',
    tagline: 'Test deterministic DXF & PDF takeoff on small jobs',
    priceINR: 0,
    priceUSD: 0,
    maxProjects: 3,
    features: [
      'Up to 3 active CAD projects',
      'Deterministic DXF & PDF quantity takeoff',
      '2D interactive CAD verification canvas',
      'Basic CSV & JSON export',
    ],
  },
  {
    id: 'pro',
    name: 'Contractor Pro',
    tagline: 'Built for tendering teams, QS consultants & contractors',
    priceINR: 2999,
    priceUSD: 49,
    maxProjects: null,
    features: [
      'Unlimited CAD projects & drawing revisions',
      'Material procurement (Cement, Sand, Aggregate, Rebar by dia)',
      'Schedule-driven BBS + Plan-vs-Schedule audit',
      'Multi-sheet Excel (.xlsx) with live formulas & PDF Bid Reports',
      'CAD Revision Diff (Rev 1 vs Rev 2) & AI Engineering Mentor',
    ],
  },
  {
    id: 'enterprise',
    name: 'Enterprise Firm',
    tagline: 'Multi-engineer teams, custom DSR rate cards & DWG cloud',
    priceINR: 8999,
    priceUSD: 149,
    maxProjects: null,
    features: [
      'Everything in Contractor Pro',
      'Shared company Rate Cards & Firebase multi-user orgs',
      'Server-side .DWG conversion & batch tender workflows',
      'Priority engineering support & API access',
    ],
  },
];
