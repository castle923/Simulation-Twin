from glob import glob

from setuptools import setup

package_name = 'fc01_agf'

setup(
    name=package_name,
    version='0.1.0',
    packages=[package_name],
    data_files=[
        ('share/ament_index/resource_index/packages', ['resource/' + package_name]),
        ('share/' + package_name, ['package.xml']),
        ('share/' + package_name + '/launch', glob('launch/*.py')),
        ('share/' + package_name + '/config', glob('config/*')),
        ('share/' + package_name + '/maps', glob('maps/*')),
    ],
    install_requires=['setuptools'],
    zip_safe=True,
    maintainer='twin',
    maintainer_email='twin@example.com',
    description='FC-01 AGF Nav2 bringup, task manager, fake world',
    license='Proprietary',
    tests_require=['pytest'],
    entry_points={
        'console_scripts': [
            'task_manager = fc01_agf.task_manager:main',
            'fake_world = fc01_agf.fake_world:main',
            'order_check = fc01_agf.order_check:main',
        ],
    },
)
