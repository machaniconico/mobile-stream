cmake_minimum_required(VERSION 3.22.1)

project(mobile_live_caster_live2d_store LANGUAGES CXX)

add_library(live2d_package_store_posix STATIC Live2DPackageStorePosix.cpp)
target_include_directories(live2d_package_store_posix PUBLIC ${CMAKE_CURRENT_SOURCE_DIR})
target_compile_features(live2d_package_store_posix PUBLIC cxx_std_17)
target_compile_options(live2d_package_store_posix PRIVATE -Wall -Wextra -Werror)

if(ANDROID)
    add_library(livecaster_package_store SHARED
        CubismNativeLive2DRendererJni.cpp
        Live2DFrameReadback.cpp
        Live2DNativeSdkProbe.cpp
        Live2DPackageNativeStore.cpp)
    target_include_directories(livecaster_package_store PRIVATE ${CMAKE_CURRENT_SOURCE_DIR})
    target_compile_features(livecaster_package_store PRIVATE cxx_std_17)
    target_link_libraries(livecaster_package_store PRIVATE live2d_package_store_posix)
    target_compile_options(livecaster_package_store PRIVATE -Wall -Wextra -Werror)
endif()

option(MLC_VOICE_PITCH_SIGNALSMITH "Build the Signalsmith Stretch voice pitch JNI library" OFF)

if(MLC_VOICE_PITCH_SIGNALSMITH AND ANDROID)
    set(MLC_VOICE_PITCH_REPO_ROOT "${CMAKE_CURRENT_SOURCE_DIR}/../../../../..")
    set(MLC_VOICE_PITCH_SHARED_DIR "${MLC_VOICE_PITCH_REPO_ROOT}/shared/cpp/voice-pitch")
    set(MLC_VOICE_PITCH_SIGNALSMITH_DIR "${MLC_VOICE_PITCH_REPO_ROOT}/third_party/signalsmith")
    add_library(livecaster_voice_pitch SHARED
        VoicePitchJni.cpp
        "${MLC_VOICE_PITCH_SHARED_DIR}/MlcVoicePitchShifter.cpp")
    target_include_directories(livecaster_voice_pitch PRIVATE "${MLC_VOICE_PITCH_SHARED_DIR}")
    target_include_directories(livecaster_voice_pitch SYSTEM PRIVATE
        "${MLC_VOICE_PITCH_SIGNALSMITH_DIR}/signalsmith-stretch/include"
        "${MLC_VOICE_PITCH_SIGNALSMITH_DIR}/signalsmith-linear/include")
    target_compile_features(livecaster_voice_pitch PRIVATE cxx_std_17)
    target_compile_options(livecaster_voice_pitch PRIVATE -Wall -Wextra -Werror)
    target_link_options(livecaster_voice_pitch PRIVATE "-Wl,-z,max-page-size=16384")
endif()

option(MLC_VRM_GPU_DIRECT "Build the VRM HardwareBuffer adapter" OFF)
if(ANDROID AND MLC_VRM_GPU_DIRECT)
    add_library(livecaster_vrm_gpu SHARED VrmGpuDirectJni.cpp)
    target_compile_features(livecaster_vrm_gpu PRIVATE cxx_std_17)
    target_compile_options(livecaster_vrm_gpu PRIVATE -Wall -Wextra -Werror)
    target_link_libraries(livecaster_vrm_gpu PRIVATE EGL GLESv2 dl)
    target_link_options(livecaster_vrm_gpu PRIVATE "-Wl,-z,max-page-size=16384")
endif()
