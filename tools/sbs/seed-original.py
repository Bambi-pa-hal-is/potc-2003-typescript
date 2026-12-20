"""Seed gameplay RNGs in the running SBS test copy only; retail files stay untouched.

Engine has global state; Location's CRT rand has thread-local state. The test
wraps Location's thread-state lookup so its next rand call seeds the
original thread-local generator. The original rand recurrence stays intact.
Other modules, timing and order of calls remain outside the guarantee.
"""
import ctypes as c
from ctypes import wintypes as w
import hashlib
import json
from pathlib import Path
import struct
import sys

ROOT = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(ROOT / 'tools'))
from sbs_mapship import k32, module_base, read, write

pid, seed = int(sys.argv[1]), int(sys.argv[2])
if not 0 <= seed <= 0xffffffff:
    raise ValueError('seed must be uint32')
test = ROOT / 'test-install'
for name, digest in [('ENGINE.exe', '506496288549cc3d49085684d8d5669cc2acdf1b246b403dea156d1d4397c1a3'),
                     ('MODULES/Location.dll', '3c7feee5e37e2fbc03bf6a6fc0ed3adae46835b70327fb19119c2646e3e4ae8f')]:
    if hashlib.sha256((test / name).read_bytes()).hexdigest() != digest:
        raise RuntimeError(f'Unsupported game build: {name}')
k32.CloseHandle.argtypes = [w.HANDLE]
k32.QueryFullProcessImageNameW.argtypes = [w.HANDLE, w.DWORD, w.LPWSTR, c.POINTER(w.DWORD)]
k32.VirtualAllocEx.argtypes = [w.HANDLE, c.c_void_p, c.c_size_t, w.DWORD, w.DWORD]
k32.VirtualAllocEx.restype = c.c_void_p
k32.VirtualProtectEx.argtypes = [w.HANDLE, c.c_void_p, c.c_size_t, w.DWORD, c.POINTER(w.DWORD)]
k32.FlushInstructionCache.argtypes = [w.HANDLE, c.c_void_p, c.c_size_t]
nt = c.WinDLL('ntdll')
nt.NtSuspendProcess.argtypes = nt.NtResumeProcess.argtypes = [w.HANDLE]
h = k32.OpenProcess(0x10 | 0x20 | 0x08 | 0x400 | 0x800, False, pid)
if not h:
    raise c.WinError(c.get_last_error())
def protect(address, size, mode):
    old = w.DWORD()
    if not k32.VirtualProtectEx(h, address, size, mode, c.byref(old)):
        raise c.WinError(c.get_last_error())
    return old.value
def code(state, block, getptd):
    # Called in place of rand's CALL _getptd. Preserve its returned pointer,
    # seed that original CRT thread state once, then let original rand run.
    return (b'\xe8' + struct.pack('<i', getptd - block - 5)
            + b'\x83\x3d' + struct.pack('<I', state + 4) + b'\x00\x74\x13'
            + b'\x8b\x0d' + struct.pack('<I', state) + b'\x89\x48\x14'
            + b'\xc7\x05' + struct.pack('<I', state + 4) + b'\x00\x00\x00\x00\xc3')
suspended = False
try:
    image = c.create_unicode_buffer(32768); size = w.DWORD(len(image))
    if not k32.QueryFullProcessImageNameW(h, 0, image, c.byref(size)):
        raise c.WinError(c.get_last_error())
    if Path(image.value).resolve() != (test / 'ENGINE.exe').resolve():
        raise RuntimeError('Refusing to instrument any process except test-install/ENGINE.exe')
    engine, location = module_base(pid, 'ENGINE.exe'), module_base(pid, 'Location.dll')
    target = location + 0x2d72d
    if nt.NtSuspendProcess(h) != 0:
        raise RuntimeError('Could not suspend test process for atomic seed update')
    suspended = True
    first = read(h, target, 5)
    if first[0] == 0xe8 and first != bytes.fromhex('e814100000'):
        block = target + 5 + struct.unpack('<i', first[1:])[0]
        state = block + 4096
        if read(h, block, len(code(state, block, location + 0x2e746))) != code(state, block, location + 0x2e746):
            raise RuntimeError('Unexpected existing RNG hook')
    else:
        if first != bytes.fromhex('e814100000'):
            raise RuntimeError('Unexpected Location rand instructions')
        block = k32.VirtualAllocEx(h, None, 8192, 0x3000, 0x04)
        if not block or block + 8192 > 0xffffffff:
            raise RuntimeError('Could not allocate 32-bit test RNG storage')
        state = block + 4096
        write(h, block, code(state, block, location + 0x2e746))
        write(h, state, struct.pack('<II', seed, 1))
        protect(block, 4096, 0x20)
        jump = b'\xe8' + struct.pack('<i', block - target - 5)
        old = protect(target, 5, 0x40)
        try:
            write(h, target, jump)
            if not k32.FlushInstructionCache(h, target, 5):
                raise c.WinError(c.get_last_error())
        finally:
            protect(target, 5, old)
    write(h, state, struct.pack('<II', seed, 1))
    # Engine's global state, established by the original rand function dossier.
    write(h, engine + 0x6c8d0, struct.pack('<I', seed))
    if read(h, state, 8) != struct.pack('<II', seed, 1) or read(h, engine + 0x6c8d0, 4) != struct.pack('<I', seed):
        raise RuntimeError('Seed readback failed')
    print(json.dumps({'seed': seed, 'engineState': hex(engine + 0x6c8d0), 'locationState': hex(state),
                      'algorithm': 'msvc-rand15', 'scope': 'engine + next Location rand caller thread; other modules excluded'}))
finally:
    if suspended:
        if nt.NtResumeProcess(h) != 0:
            raise RuntimeError('Could not resume test process')
    k32.CloseHandle(h)
