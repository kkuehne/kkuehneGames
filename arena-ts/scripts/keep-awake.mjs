#!/usr/bin/env node
// Blockiert den Standby des Rechners, solange dieses Skript laeuft.
// Gedacht fuer "pnpm dev": laeuft der Server/Client, geht der Laptop nicht schlafen.
//
//   node scripts/keep-awake.mjs            Standby blockieren (Bildschirm darf ausgehen)
//   node scripts/keep-awake.mjs --display  zusaetzlich den Bildschirm anlassen
//   node scripts/keep-awake.mjs --watch 1234 --watch 5678
//                                          nur wachhalten, solange diese Prozesse leben
//
// Es wird nichts dauerhaft umgestellt: der Request haengt an diesem Prozess und
// verschwindet von allein, sobald er endet (auch nach Strg+C).

import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const argv = process.argv.slice(2);
const keepDisplayOn = argv.includes('--display');

const watchPids = [];
for (let i = 0; i < argv.length; i += 1) {
  if (argv[i] !== '--watch') continue;
  const pid = Number(argv[i + 1]);
  if (Number.isInteger(pid) && pid > 0) watchPids.push(pid);
}

let helper = null;
let stopRequested = false;

function stop(code = 0) {
  if (stopRequested) return;
  stopRequested = true;
  if (helper && helper.exitCode === null && !helper.killed) {
    helper.kill();
  }
  setTimeout(() => process.exit(code), 150);
}

function startWindowsHelper() {
  const script = path.join(scriptDir, 'keep-awake.ps1');
  const args = [
    '-NoProfile',
    '-NonInteractive',
    '-ExecutionPolicy', 'Bypass',
    '-File', script,
    '-ParentPid', String(process.pid),
  ];
  if (keepDisplayOn) args.push('-KeepDisplayOn');

  helper = spawn('powershell.exe', args, { stdio: ['ignore', 'inherit', 'inherit'], windowsHide: true });
  helper.on('error', (err) => {
    console.error(`[keep-awake] PowerShell konnte nicht gestartet werden: ${err.message}`);
    stop(1);
  });
  helper.on('exit', (code) => {
    helper = null;
    if (!stopRequested) {
      console.error(`[keep-awake] Helfer beendet (Code ${code}). Standby ist wieder erlaubt.`);
      stop(code === 0 ? 0 : 1);
    }
  });
}

function startMacHelper() {
  // caffeinate haelt den Mac wach, solange der uebergebene Prozess laeuft.
  const flags = keepDisplayOn ? '-dims' : '-ims';
  helper = spawn('caffeinate', [flags, '-w', String(process.pid)], { stdio: 'ignore' });
  helper.on('error', () => {
    console.error('[keep-awake] caffeinate nicht gefunden - Standby bleibt aktiv.');
    stop(1);
  });
  console.log('[keep-awake] caffeinate aktiv - Standby blockiert.');
}

function startLinuxHelper() {
  helper = spawn(
    'systemd-inhibit',
    ['--what=sleep:idle', '--mode=block', '--why=arena-ts dev laeuft', 'sleep', 'infinity'],
    { stdio: 'ignore' },
  );
  helper.on('error', () => {
    console.error('[keep-awake] systemd-inhibit nicht verfuegbar - bitte Standby manuell abschalten.');
    stop(1);
  });
  console.log('[keep-awake] systemd-inhibit aktiv - Standby blockiert.');
}

switch (process.platform) {
  case 'win32':
    startWindowsHelper();
    break;
  case 'darwin':
    startMacHelper();
    break;
  default:
    startLinuxHelper();
}

function isAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return err.code === 'EPERM';
  }
}

if (watchPids.length > 0) {
  console.log(`[keep-awake] beobachte Prozess(e): ${watchPids.join(', ')}`);
  const timer = setInterval(() => {
    if (watchPids.some(isAlive)) return;
    console.log('[keep-awake] beobachtete Prozesse beendet - Standby wieder erlaubt.');
    clearInterval(timer);
    stop(0);
  }, 5000);
  timer.unref();
}

process.on('SIGINT', () => stop(0));
process.on('SIGTERM', () => stop(0));
process.on('SIGHUP', () => stop(0));
process.on('exit', () => {
  if (helper && helper.exitCode === null && !helper.killed) helper.kill();
});
