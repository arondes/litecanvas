{
  "targets": [
    {
      "target_name": "litecanvas_libraw",
      "sources": [
        "litecanvas_libraw.cc"
      ],
      "defines": [
        "NAPI_VERSION=8",
        "NAPI_DISABLE_CPP_EXCEPTIONS"
      ],
      "cflags!": [
        "-fno-exceptions"
      ],
      "cflags_cc!": [
        "-fno-exceptions"
      ],
      "conditions": [
        [
          "OS=='linux'",
          {
            "cflags_cc": [
              "-O3",
              "-std=c++17",
              "-fopenmp",
              "<!@(pkg-config --cflags libraw_r 2>/dev/null || pkg-config --cflags libraw 2>/dev/null || echo '')"
            ],
            "libraries": [
              "-fopenmp",
              "<!@(pkg-config --libs libraw_r 2>/dev/null || pkg-config --libs libraw 2>/dev/null || echo '-lraw_r')"
            ]
          }
        ],
        [
          "OS=='mac'",
          {
            "xcode_settings": {
              "CLANG_CXX_LIBRARY": "libc++",
              "GCC_ENABLE_CPP_EXCEPTIONS": "NO",
              "OTHER_CPLUSPLUSFLAGS": [
                "-O3",
                "-std=c++17",
                "<!@(pkg-config --cflags libraw_r 2>/dev/null || pkg-config --cflags libraw 2>/dev/null || echo '')"
              ]
            },
            "libraries": [
              "<!@(pkg-config --libs libraw_r 2>/dev/null || pkg-config --libs libraw 2>/dev/null || echo '-lraw_r')"
            ]
          }
        ],
        [
          "OS=='win'",
          {
            "include_dirs": [
              "<!(node -e \"console.log(((process.env.LIBRAW_ROOT || 'C:/LibRaw').replace(/\\\\/g, '/') + '/include'))\")",
              "<!(node -e \"console.log(((process.env.LIBRAW_ROOT || 'C:/LibRaw').replace(/\\\\/g, '/'))) \")"
            ],
            "libraries": [
              "<!(node -e \"console.log(((process.env.LIBRAW_ROOT || 'C:/LibRaw').replace(/\\\\/g, '/') + '/lib/libraw.lib'))\")"
            ],
            "msvs_settings": {
              "VCCLCompilerTool": {
                "Optimization": 3,
                "OpenMP": "true",
                "ExceptionHandling": 0,
                "AdditionalOptions": [
                  "/std:c++17"
                ]
              }
            }
          }
        ]
      ]
    }
  ]
}
