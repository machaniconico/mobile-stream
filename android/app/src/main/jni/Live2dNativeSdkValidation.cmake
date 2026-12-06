function(mlc_live2d_require_sha256 value label)
    string(LENGTH "${value}" value_length)
    if(NOT value_length EQUAL 64 OR NOT "${value}" MATCHES "^[0-9a-f]+$")
        message(FATAL_ERROR "${label} must be a lowercase SHA-256 value.")
    endif()
endfunction()

function(mlc_live2d_fingerprint_linked_source_tree sdk_root output_sha256 output_file_count output_total_size)
    if(NOT IS_ABSOLUTE "${sdk_root}")
        message(FATAL_ERROR "Live2D native SDK root must be absolute.")
    endif()

    file(GLOB_RECURSE linked_source_files
        LIST_DIRECTORIES FALSE
        RELATIVE "${sdk_root}"
        "${sdk_root}/Core/include/*"
        "${sdk_root}/Framework/*")
    list(FILTER linked_source_files EXCLUDE REGEX "^Framework/\\.git(/|$)")
    list(SORT linked_source_files)

    set(fingerprint_payload "")
    set(file_count 0)
    set(total_size 0)
    foreach(relative_path IN LISTS linked_source_files)
        if(relative_path MATCHES "[|;]")
            message(FATAL_ERROR "Live2D linked source path cannot be fingerprinted safely.")
        endif()
        set(source_path "${sdk_root}/${relative_path}")
        if(IS_SYMLINK "${source_path}" OR NOT EXISTS "${source_path}" OR IS_DIRECTORY "${source_path}")
            message(FATAL_ERROR "Live2D linked source tree contains an unsafe entry.")
        endif()
        file(SIZE "${source_path}" source_size)
        file(SHA256 "${source_path}" source_sha256)
        mlc_live2d_require_sha256("${source_sha256}" "Live2D linked source hash")
        string(APPEND fingerprint_payload "${relative_path}|${source_size}|${source_sha256}\n")
        math(EXPR file_count "${file_count} + 1")
        math(EXPR total_size "${total_size} + ${source_size}")
    endforeach()

    if(file_count EQUAL 0)
        message(FATAL_ERROR "Live2D linked source tree is empty.")
    endif()
    string(SHA256 source_tree_sha256 "${fingerprint_payload}")
    set(${output_sha256} "${source_tree_sha256}" PARENT_SCOPE)
    set(${output_file_count} "${file_count}" PARENT_SCOPE)
    set(${output_total_size} "${total_size}" PARENT_SCOPE)
endfunction()

function(mlc_live2d_verify_linked_source_tree sdk_root expected_sha256 expected_file_count expected_total_size)
    mlc_live2d_require_sha256("${expected_sha256}" "Live2D linked source tree fingerprint")
    if(NOT "${expected_file_count}" MATCHES "^[0-9]+$" OR expected_file_count LESS 1 OR
       NOT "${expected_total_size}" MATCHES "^[0-9]+$" OR expected_total_size LESS 1)
        message(FATAL_ERROR "Live2D linked source tree size metadata is invalid.")
    endif()

    mlc_live2d_fingerprint_linked_source_tree(
        "${sdk_root}"
        actual_sha256
        actual_file_count
        actual_total_size)
    if(NOT "${actual_sha256}" STREQUAL "${expected_sha256}" OR
       NOT actual_file_count EQUAL expected_file_count OR
       NOT actual_total_size EQUAL expected_total_size)
        message(FATAL_ERROR "Live2D linked source tree changed after SDK verification.")
    endif()
endfunction()

function(mlc_live2d_verify_bound_file sdk_root relative_path expected_sha256 expected_size label)
    mlc_live2d_require_sha256("${expected_sha256}" "${label} fingerprint")
    if(NOT "${expected_size}" MATCHES "^[0-9]+$" OR expected_size LESS 1 OR
       IS_ABSOLUTE "${relative_path}" OR relative_path MATCHES "(^|/)\\.\\.(/|$)" OR
       relative_path MATCHES "[|;]")
        message(FATAL_ERROR "${label} binding metadata is invalid.")
    endif()

    set(bound_path "${sdk_root}/${relative_path}")
    if(IS_SYMLINK "${bound_path}" OR NOT EXISTS "${bound_path}" OR IS_DIRECTORY "${bound_path}")
        message(FATAL_ERROR "${label} is missing or unsafe.")
    endif()
    file(SIZE "${bound_path}" actual_size)
    file(SHA256 "${bound_path}" actual_sha256)
    if(NOT actual_size EQUAL expected_size OR NOT "${actual_sha256}" STREQUAL "${expected_sha256}")
        message(FATAL_ERROR "${label} changed after SDK verification.")
    endif()
endfunction()

function(mlc_live2d_require_supported_android_abi supported_abis android_abi output_token)
    if(NOT "${android_abi}" MATCHES "^[A-Za-z0-9_-]+$")
        message(FATAL_ERROR "Android ABI name is invalid.")
    endif()
    list(FIND supported_abis "${android_abi}" supported_abi_index)
    if(supported_abi_index EQUAL -1)
        message(FATAL_ERROR "Android ABI ${android_abi} is not covered by the verified Live2D SDK fingerprint.")
    endif()
    string(REPLACE "-" "_" android_abi_token "${android_abi}")
    set(${output_token} "${android_abi_token}" PARENT_SCOPE)
endfunction()

function(mlc_live2d_add_build_verification_target
         target_name
         sdk_root
         expected_tree_sha256
         expected_tree_file_count
         expected_tree_total_size
         core_relative_path
         expected_core_sha256
         expected_core_size
         core_label)
    if(NOT "${target_name}" MATCHES "^[A-Za-z0-9_.+-]+$" OR TARGET "${target_name}")
        message(FATAL_ERROR "Live2D build verification target name is invalid or already in use.")
    endif()

    set(verification_script
        "${CMAKE_CURRENT_FUNCTION_LIST_DIR}/Live2dNativeSdkBuildVerification.cmake")
    if(NOT EXISTS "${verification_script}" OR IS_SYMLINK "${verification_script}")
        message(FATAL_ERROR "Live2D build verification script is missing or unsafe.")
    endif()

    add_custom_target("${target_name}" ALL
        COMMAND "${CMAKE_COMMAND}"
            "-DMLC_LIVE2D_VERIFY_SDK_ROOT:PATH=${sdk_root}"
            "-DMLC_LIVE2D_VERIFY_TREE_SHA256:STRING=${expected_tree_sha256}"
            "-DMLC_LIVE2D_VERIFY_TREE_FILE_COUNT:STRING=${expected_tree_file_count}"
            "-DMLC_LIVE2D_VERIFY_TREE_TOTAL_SIZE:STRING=${expected_tree_total_size}"
            "-DMLC_LIVE2D_VERIFY_CORE_RELATIVE_PATH:STRING=${core_relative_path}"
            "-DMLC_LIVE2D_VERIFY_CORE_SHA256:STRING=${expected_core_sha256}"
            "-DMLC_LIVE2D_VERIFY_CORE_SIZE:STRING=${expected_core_size}"
            "-DMLC_LIVE2D_VERIFY_CORE_LABEL:STRING=${core_label}"
            -P "${verification_script}"
        COMMENT "Re-verifying linked Live2D SDK inputs"
        VERBATIM)
endfunction()
