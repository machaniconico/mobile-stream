cmake_minimum_required(VERSION 3.22.1)

foreach(required_variable IN ITEMS
        MLC_LIVE2D_VERIFY_SDK_ROOT
        MLC_LIVE2D_VERIFY_TREE_SHA256
        MLC_LIVE2D_VERIFY_TREE_FILE_COUNT
        MLC_LIVE2D_VERIFY_TREE_TOTAL_SIZE
        MLC_LIVE2D_VERIFY_CORE_RELATIVE_PATH
        MLC_LIVE2D_VERIFY_CORE_SHA256
        MLC_LIVE2D_VERIFY_CORE_SIZE
        MLC_LIVE2D_VERIFY_CORE_LABEL)
    if(NOT DEFINED ${required_variable} OR "${${required_variable}}" STREQUAL "")
        message(FATAL_ERROR "Live2D build verification input ${required_variable} is missing.")
    endif()
endforeach()

include("${CMAKE_CURRENT_LIST_DIR}/Live2dNativeSdkValidation.cmake")

mlc_live2d_verify_linked_source_tree(
    "${MLC_LIVE2D_VERIFY_SDK_ROOT}"
    "${MLC_LIVE2D_VERIFY_TREE_SHA256}"
    "${MLC_LIVE2D_VERIFY_TREE_FILE_COUNT}"
    "${MLC_LIVE2D_VERIFY_TREE_TOTAL_SIZE}")
mlc_live2d_verify_bound_file(
    "${MLC_LIVE2D_VERIFY_SDK_ROOT}"
    "${MLC_LIVE2D_VERIFY_CORE_RELATIVE_PATH}"
    "${MLC_LIVE2D_VERIFY_CORE_SHA256}"
    "${MLC_LIVE2D_VERIFY_CORE_SIZE}"
    "${MLC_LIVE2D_VERIFY_CORE_LABEL}")
