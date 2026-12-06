#![no_std]
#![no_main]

use core::panic::PanicInfo;

const HEAP_SIZE: usize = 8 * 1024 * 1024;

#[repr(align(8))]
#[allow(dead_code)]
struct Heap([u8; HEAP_SIZE]);

static mut HEAP: Heap = Heap([0; HEAP_SIZE]);
static mut HEAP_OFFSET: usize = 8;

#[no_mangle]
pub extern "C" fn alloc(size: usize) -> *mut u8 {
    unsafe {
        let offset = (HEAP_OFFSET + 7) & !7;
        if offset + size > HEAP_SIZE {
            return core::ptr::null_mut();
        }
        HEAP_OFFSET = offset + size;
        (core::ptr::addr_of_mut!(HEAP) as *mut u8).add(offset)
    }
}

#[no_mangle]
pub extern "C" fn reset_heap() {
    unsafe {
        HEAP_OFFSET = 8;
    }
}

unsafe fn takes_left(
    left_index: usize,
    right_index: usize,
    keys: *const f64,
    directions: *const u32,
    key_count: usize,
    len: usize,
) -> bool {
    for key_index in 0..key_count {
        let offset = key_index * len;
        let left = *keys.add(offset + left_index);
        let right = *keys.add(offset + right_index);
        if left < right {
            return *directions.add(key_index) == 0;
        }
        if left > right {
            return *directions.add(key_index) != 0;
        }
    }
    true
}

/// Stable bottom-up merge sort over indices, ordered by `key_count`
/// column-major f64 keys. `directions` is one u32 per key (0 asc, 1 desc).
#[no_mangle]
pub extern "C" fn sort_indices_multi(
    keys: *const f64,
    directions: *const u32,
    indices: *mut u32,
    scratch: *mut u32,
    len: usize,
    key_count: usize,
) {
    unsafe {
        if len < 2
            || key_count == 0
            || keys.is_null()
            || directions.is_null()
            || indices.is_null()
            || scratch.is_null()
        {
            return;
        }
        for index in 0..len {
            *indices.add(index) = index as u32;
        }
        let mut source = indices;
        let mut target = scratch;
        let mut width = 1usize;
        while width < len {
            let mut start = 0usize;
            while start < len {
                let middle = core::cmp::min(start + width, len);
                let end = core::cmp::min(start + width * 2, len);
                let mut left = start;
                let mut right = middle;
                let mut out = start;
                while left < middle && right < end {
                    let left_index = *source.add(left) as usize;
                    let right_index = *source.add(right) as usize;
                    if takes_left(left_index, right_index, keys, directions, key_count, len) {
                        *target.add(out) = left_index as u32;
                        left += 1;
                    } else {
                        *target.add(out) = right_index as u32;
                        right += 1;
                    }
                    out += 1;
                }
                while left < middle {
                    *target.add(out) = *source.add(left);
                    left += 1;
                    out += 1;
                }
                while right < end {
                    *target.add(out) = *source.add(right);
                    right += 1;
                    out += 1;
                }
                start += width * 2;
            }
            let swap = source;
            source = target;
            target = swap;
            width *= 2;
        }
        if source != indices {
            for index in 0..len {
                *indices.add(index) = *source.add(index);
            }
        }
    }
}

#[panic_handler]
fn panic(_: &PanicInfo) -> ! {
    loop {}
}
