import sys; sys.path.insert(0,'.')
from plate_tool2 import edit
P='modern/_all_parts/'; G=0.175; R=[(0.5,1.0,0.1)]
jobs={
 'planetary_stabe_assembly_blues_2_rafted': dict(swap={'3':P+'PGC5MT_planetary_gear_core.STL','6':P+'PGC5MT_planetary_gear_core.STL',**{k:P+'DS5O_drive_shaft.STL' for k in '1489'}},pingap={'7':G},ranges={'7':R}),
 'planetary_stabe_assembly_blues_3': dict(swap={'4':P+'PGC5OT_planetary_gear_core.STL','5':P+'DS5O_drive_shaft.STL'}),
 'crank_assembly_blues_rafted': dict(swap={'4':P+'CSP_crank_spindle.STL','8':P+'CSP_crank_spindle.STL','11':P+'DS5OL_drive_shaft.STL','14':P+'DS5OL_drive_shaft.STL'},infill={k:'100%' for k in ['9','10','11','12','14']},pingap={'13':G},ranges={'13':R}),
 'fan_assembly_blues': dict(swap={'5':P+'CSP_crank_spindle.STL','7':P+'DS5OL_drive_shaft.STL'},infill={k:'100%' for k in ['6','7','10']},pingap={'11':G},ranges={'11':R}),
 'crank_assembly_grays_1': dict(swap={'2':P+'CSP_crank_spindle.STL','5':P+'CSP_crank_spindle.STL'}),
 'crank_assembly_grays_2': dict(swap={'2':P+'CSP_crank_spindle.STL','5':P+'CSP_crank_spindle.STL'}),
 'crank_assembly_grays_3': dict(swap={'2':P+'CSP_crank_spindle.STL','5':P+'CSP_crank_spindle.STL'}),
}
for name,kw in jobs.items():
    print('==',name); edit(f'src/{name}.3mf',f'out/{name}_v2.3mf',**kw)
