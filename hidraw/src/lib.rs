//! Node addon: `feature(fd, set, buffer)` sends (`set` true) or reads a HID
//! feature report on an open hidraw device. The first byte of the buffer is
//! the report id. Returns the number of bytes, or the error number negated.
//!
//! Node's C interface is declared here by hand; it is stable across versions
//! and this needs only a few functions of it.

use std::ffi::{c_char, c_int, c_ulong, c_void};
use std::ptr::null_mut;

type Env = *mut c_void;
type Value = *mut c_void;

extern "C" {
    fn ioctl(fd: c_int, request: c_ulong, ...) -> c_int;

    fn napi_get_cb_info(env: Env, info: *mut c_void, argc: *mut usize, argv: *mut Value, this: *mut Value, data: *mut *mut c_void) -> c_int;
    fn napi_get_value_int32(env: Env, value: Value, result: *mut i32) -> c_int;
    fn napi_get_value_bool(env: Env, value: Value, result: *mut bool) -> c_int;
    fn napi_get_buffer_info(env: Env, value: Value, data: *mut *mut c_void, length: *mut usize) -> c_int;
    fn napi_create_int32(env: Env, value: i32, result: *mut Value) -> c_int;
    fn napi_throw_type_error(env: Env, code: *const c_char, message: *const c_char) -> c_int;
    fn napi_create_function(env: Env, name: *const c_char, length: usize, cb: extern "C" fn(Env, *mut c_void) -> Value, data: *mut c_void, result: *mut Value) -> c_int;
    fn napi_set_named_property(env: Env, object: Value, name: *const c_char, value: Value) -> c_int;
}

/// `_IOWR('H', nr, len)`: HIDIOCSFEATURE is 6, HIDIOCGFEATURE is 7.
const fn request(nr: c_ulong, len: usize) -> c_ulong {
    (3 << 30) | ((len as c_ulong) << 16) | ((b'H' as c_ulong) << 8) | nr
}

extern "C" fn feature(env: Env, info: *mut c_void) -> Value {
    let mut argv = [null_mut(); 3];
    let mut argc = argv.len();
    let (mut fd, mut set) = (-1, false);
    let (mut data, mut len) = (null_mut(), 0);
    // SAFETY: the pointers are valid for the calls, and `data` and `len`
    // describe the caller's buffer, which outlives this synchronous call.
    unsafe {
        let ok = napi_get_cb_info(env, info, &mut argc, argv.as_mut_ptr(), null_mut(), null_mut()) == 0
            && argc == 3
            && napi_get_value_int32(env, argv[0], &mut fd) == 0
            && napi_get_value_bool(env, argv[1], &mut set) == 0
            && napi_get_buffer_info(env, argv[2], &mut data, &mut len) == 0
            && (1..=4096).contains(&len);
        if !ok {
            napi_throw_type_error(env, null_mut(), c"feature(fd, set, buffer)".as_ptr());
            return null_mut();
        }
        let mut n = ioctl(fd, request(if set { 6 } else { 7 }, len), data);
        if n < 0 {
            n = -std::io::Error::last_os_error().raw_os_error().unwrap_or(5);
        }
        let mut result = null_mut();
        napi_create_int32(env, n, &mut result);
        result
    }
}

/// # Safety
/// Called by Node when it loads the addon.
#[no_mangle]
pub unsafe extern "C" fn napi_register_module_v1(env: Env, exports: Value) -> Value {
    let mut f = null_mut();
    napi_create_function(env, c"feature".as_ptr(), 7, feature, null_mut(), &mut f);
    napi_set_named_property(env, exports, c"feature".as_ptr(), f);
    exports
}
