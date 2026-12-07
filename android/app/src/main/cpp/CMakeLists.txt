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
